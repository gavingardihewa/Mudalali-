import type {
  Branch,
  BranchDiagnostic,
  BranchId,
  Cheque,
  CreditCustomer,
  DailyDrawer,
  DailyExpense,
  DebtorRiskAssessment,
  InstalmentPlan,
  BackendAnalyticsReport,
  Product,
  ProductMarginMetric,
  Sale,
  Supplier,
  CartItem
} from '../src/types/index.js';

export interface ComputeAnalyticsInput {
  branches: Branch[];
  products: Product[];
  creditCustomers: CreditCustomer[];
  instalmentPlans: InstalmentPlan[];
  cheques: Cheque[];
  sales: Sale[];
  suppliers: Supplier[];
  dailyDrawer: DailyDrawer;
  dailyExpenses: DailyExpense[];
  simulatedPurchaseAmount?: number;
  branchScope?: 'all' | BranchId;
}

function safeNum(value: unknown, fallback: number = 0): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function safeNonNeg(value: unknown, fallback: number = 0): number {
  const n = safeNum(value, fallback);
  return n < 0 ? 0 : n;
}

function daysBetweenDateString(dateStr: string | undefined, nowMs: number): number {
  if (!dateStr) return 90;
  const parsed = Date.parse(dateStr);
  if (Number.isNaN(parsed)) return 30;
  const diff = Math.floor((nowMs - parsed) / (1000 * 60 * 60 * 24));
  return Math.max(0, diff);
}

function isWithinNextDays(dateStr: string | undefined, days: number, nowMs: number): boolean {
  if (!dateStr) return false;
  const parsed = Date.parse(dateStr);
  if (Number.isNaN(parsed)) return false;
  const diffDays = (parsed - nowMs) / (1000 * 60 * 60 * 24);
  return diffDays >= -2 && diffDays <= days; // include recently matured pending items up to +N days
}

function addMonthsClampedIso(startDateStr: string | undefined, monthsToAdd: number): string {
  const base = startDateStr ? new Date(`${startDateStr.split('T')[0]}T12:00:00Z`) : new Date();
  const safeBase = Number.isNaN(base.getTime()) ? new Date() : base;
  const targetYear = safeBase.getUTCFullYear();
  const targetMonthIndex = safeBase.getUTCMonth() + monthsToAdd;
  const day = safeBase.getUTCDate();

  // Compute last day of target month cleanly without 29/30/31 rollover
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  const result = new Date(Date.UTC(targetYear, targetMonthIndex, clampedDay));
  return result.toISOString().split('T')[0];
}

/**
 * Core Backend Financial Calculations & SME Algorithms Engine
 */
export function computeBusinessAnalytics(input: ComputeAnalyticsInput): BackendAnalyticsReport {
  const nowMs = Date.now();
  const raw = input && typeof input === 'object' ? input : ({} as ComputeAnalyticsInput);

  const branches = Array.isArray(raw.branches) ? raw.branches : [];
  const products = Array.isArray(raw.products) ? raw.products : [];
  const creditCustomers = Array.isArray(raw.creditCustomers) ? raw.creditCustomers : [];
  const instalmentPlans = Array.isArray(raw.instalmentPlans) ? raw.instalmentPlans : [];
  const cheques = Array.isArray(raw.cheques) ? raw.cheques : [];
  const sales = Array.isArray(raw.sales) ? raw.sales : [];
  const suppliers = Array.isArray(raw.suppliers) ? raw.suppliers : [];
  const dailyDrawer = raw.dailyDrawer && typeof raw.dailyDrawer === 'object' ? raw.dailyDrawer : undefined;
  const dailyExpenses = Array.isArray(raw.dailyExpenses) ? raw.dailyExpenses : [];
  const simulatedPurchaseAmount = safeNonNeg(raw.simulatedPurchaseAmount, 2000000);
  const branchScope = raw.branchScope || 'all';

  const inScope = (branchId: BranchId) => branchScope === 'all' || branchId === branchScope;

  const scopedCustomers = creditCustomers.filter(c => c && inScope(c.branchId));
  const scopedPlans = instalmentPlans.filter(p => p && inScope(p.branchId));
  const scopedCheques = cheques.filter(ch => ch && inScope(ch.branchId));
  const scopedSales = sales.filter(s => s && inScope(s.branchId));
  const scopedExpenses = dailyExpenses.filter(e => e && inScope(e.branchId));

  // ---------------------------------------------------------------------------
  // 1. CASH FLOW & REALIZED COLLECTIONS ALGORITHM
  // ---------------------------------------------------------------------------
  const posCashCollected = safeNonNeg(dailyDrawer?.totalCashSales, 0);
  const creditCashCollected = safeNonNeg(dailyDrawer?.totalCreditCollections, 0);
  const instalmentCashCollected = safeNonNeg(dailyDrawer?.totalInstalmentCollections, 0);
  const clearedCustomerCheques = scopedCheques
    .filter(c => c.type === 'received' && c.status === 'cleared')
    .reduce((sum, c) => sum + safeNonNeg(c.amount, 0), 0);

  const totalActuallyCollected =
    posCashCollected + creditCashCollected + instalmentCashCollected + clearedCustomerCheques;

  const pettyCashExpenses = Math.max(
    safeNonNeg(dailyDrawer?.totalCashExpenses, 0),
    scopedExpenses.reduce((sum, e) => sum + safeNonNeg(e.amount, 0), 0)
  );

  const cashConversionRatePct =
    totalActuallyCollected + pettyCashExpenses > 0
      ? Number(((totalActuallyCollected / (totalActuallyCollected + pettyCashExpenses)) * 100).toFixed(1))
      : 100;

  const currentCashInDrawer = safeNum(dailyDrawer?.expectedClosingCash, 0);

  // ---------------------------------------------------------------------------
  // 2. DEBTOR CREDIT RISK SCORING ALGORITHM (0-100 SCALE)
  // ---------------------------------------------------------------------------
  const returnedCheques = scopedCheques.filter(c => c.status === 'returned');

  const riskAssessments: DebtorRiskAssessment[] = scopedCustomers
    .filter(c => safeNonNeg(c.totalOutstanding, 0) > 0)
    .map(c => {
      const outstanding = safeNonNeg(c.totalOutstanding, 0);
      const limit = safeNonNeg(c.creditLimit, 0);
      const utilizationPct =
        limit > 0 ? Math.min(150, (outstanding / limit) * 100) : 100;
      const daysSinceLastPayment = daysBetweenDateString(c.lastPaymentDate || c.createdAt, nowMs);

      const firstToken = (c.name || '').toLowerCase().split(' ')[0];
      const customerReturnedCount = firstToken
        ? returnedCheques.filter(ch => (ch.partyName || '').toLowerCase().includes(firstToken)).length
        : 0;

      // Algorithmic scoring weights:
      // - Utilization (up to 40 pts)
      // - Days overdue / inactivity since last payment (up to 30 pts)
      // - Returned cheques history (25 pts per bounce, capped at 30 pts)
      // - Watchlist trust flag (+15 pts)
      let score = 0;
      score += Math.min(40, (utilizationPct / 100) * 40);
      score += Math.min(30, (daysSinceLastPayment / 45) * 30);
      score += Math.min(30, customerReturnedCount * 25);
      if (c.creditScoreTrust === 'Watchlist') score += 15;
      else if (c.creditScoreTrust === 'Medium') score += 5;

      const riskScore = Math.min(100, Math.round(score));
      const riskTier: DebtorRiskAssessment['riskTier'] =
        riskScore >= 65 ? 'Critical' : riskScore >= 35 ? 'Elevated' : 'Low';

      let recommendedAction = 'Routine monthly statement check';
      if (customerReturnedCount > 0) {
        recommendedAction = 'Freeze credit & collect cash replacement for dishonored cheque';
      } else if (riskTier === 'Critical') {
        recommendedAction = 'Dispatch field collector & lock POS credit sales';
      } else if (riskTier === 'Elevated') {
        recommendedAction = 'Send WhatsApp payment notice before next cycle';
      }

      return {
        customerId: c.id,
        name: c.name || 'Customer',
        phone: c.phone || '',
        nicNumber: c.nicNumber || 'N/A',
        branchId: c.branchId,
        totalOutstanding: outstanding,
        creditLimit: limit,
        utilizationPct: Number(utilizationPct.toFixed(1)),
        daysSinceLastPayment,
        returnedChequesCount: customerReturnedCount,
        riskScore,
        riskTier,
        recommendedAction
      };
    })
    .sort((a, b) => b.riskScore - a.riskScore || b.totalOutstanding - a.totalOutstanding);

  const overdueInstalmentsList = scopedPlans.flatMap(plan =>
    (Array.isArray(plan.schedules) ? plan.schedules : [])
      .filter(s => s && s.status === 'overdue')
      .map(s => ({ plan, schedule: s }))
  );

  const totalCreditReceivables = scopedCustomers.reduce((s, c) => s + safeNonNeg(c.totalOutstanding, 0), 0);
  const totalOverdueInstalments = overdueInstalmentsList.reduce(
    (s, item) => s + safeNonNeg(item.schedule.amount, 0),
    0
  );
  const returnedChequesValue = returnedCheques.reduce((s, c) => s + safeNonNeg(c.amount, 0), 0);

  // ---------------------------------------------------------------------------
  // 3. CHEQUE (PDC) LIQUIDITY PROJECTION & EXPOSURE ALGORITHM
  // ---------------------------------------------------------------------------
  const pendingReceivedCheques = scopedCheques.filter(
    c => c.type === 'received' && (c.status === 'pending' || c.status === 'deposited')
  );
  const pendingIssuedCheques = scopedCheques.filter(
    c => c.type === 'issued' && (c.status === 'pending' || c.status === 'deposited')
  );

  const totalPendingInflow = pendingReceivedCheques.reduce((s, c) => s + safeNonNeg(c.amount, 0), 0);
  const totalPendingOutflow = pendingIssuedCheques.reduce((s, c) => s + safeNonNeg(c.amount, 0), 0);

  const maturing7DaysInflow = pendingReceivedCheques
    .filter(c => isWithinNextDays(c.maturityDate, 7, nowMs))
    .reduce((s, c) => s + safeNonNeg(c.amount, 0), 0);

  const maturing7DaysOutflow = pendingIssuedCheques
    .filter(c => isWithinNextDays(c.maturityDate, 7, nowMs))
    .reduce((s, c) => s + safeNonNeg(c.amount, 0), 0);

  const net7DayChequeFlow = maturing7DaysInflow - maturing7DaysOutflow;

  // Risk-discount incoming PDCs based on historical dishonor rate (minimum 5% prudence haircut)
  const totalCustomerChequesCount = Math.max(
    1,
    scopedCheques.filter(c => c.type === 'received').length
  );
  const dishonorRate = returnedCheques.filter(c => c.type === 'received').length / totalCustomerChequesCount;
  const prudenceHaircut = Math.min(0.35, Math.max(0.05, dishonorRate));
  const riskAdjustedPdcInflows = Math.round(totalPendingInflow * (1 - prudenceHaircut));

  // ---------------------------------------------------------------------------
  // 4. INVENTORY VALUATION, MARGIN & ECONOMIC REORDER ALGORITHM
  // ---------------------------------------------------------------------------
  let totalInventoryCostValue = 0;
  let totalInventoryRetailValue = 0;
  let lowStockSkuCount = 0;
  let totalSuggestedReorderCost = 0;

  const rankedProducts: ProductMarginMetric[] = products
    .filter(Boolean)
    .map(p => {
      const stocksObj: Record<string, unknown> =
        p.stocks && typeof p.stocks === 'object'
          ? (p.stocks as unknown as Record<string, unknown>)
          : {};
      const unitsInScope: number =
        branchScope === 'all'
          ? Object.values(stocksObj).reduce<number>((a, b) => a + safeNonNeg(b, 0), 0)
          : safeNonNeg(stocksObj[branchScope], 0);

      const costPrice = safeNonNeg(p.costPrice, 0);
      const wholesalePrice = safeNonNeg(p.wholesalePrice, 0);
      const retailPrice = safeNonNeg(p.retailPrice, 0);
      const minStockLevel = Math.max(1, safeNonNeg(p.minStockLevel, 5));

      const retailProfit = Math.max(0, retailPrice - costPrice);
      const retailMarginPct = retailPrice > 0 ? (retailProfit / retailPrice) * 100 : 0;
      const wholesaleProfit = Math.max(0, wholesalePrice - costPrice);
      const wholesaleMarginPct = wholesalePrice > 0 ? (wholesaleProfit / wholesalePrice) * 100 : 0;

      const stockValueCost = unitsInScope * costPrice;
      const stockValueRetail = unitsInScope * retailPrice;
      const potentialProfit = unitsInScope * retailProfit;

      totalInventoryCostValue += stockValueCost;
      totalInventoryRetailValue += stockValueRetail;

      // Target safety stock = 2x minStockLevel per branch (or 4x across all 4 branches)
      const threshold = branchScope === 'all' ? minStockLevel * 2 : minStockLevel;
      const targetLevel = branchScope === 'all' ? minStockLevel * 4 : minStockLevel * 2;
      const isLow = unitsInScope <= threshold;
      if (isLow) lowStockSkuCount += 1;

      const suggestedReorderUnits = isLow ? Math.max(1, targetLevel - unitsInScope) : 0;
      const estimatedReorderCost = suggestedReorderUnits * costPrice;
      totalSuggestedReorderCost += estimatedReorderCost;

      return {
        id: p.id,
        code: p.code || 'SKU',
        name: p.name || 'Unnamed Product',
        category: p.category,
        costPrice,
        wholesalePrice,
        retailPrice,
        unit: p.unit || 'pcs',
        retailProfit,
        retailMarginPct: Number(retailMarginPct.toFixed(1)),
        wholesaleProfit,
        wholesaleMarginPct: Number(wholesaleMarginPct.toFixed(1)),
        totalUnits: unitsInScope,
        stockValueCost,
        potentialProfit,
        suggestedReorderUnits,
        estimatedReorderCost
      };
    })
    .sort((a, b) => b.retailMarginPct - a.retailMarginPct);

  const averageGrossMarginPct =
    totalInventoryRetailValue > 0
      ? Number((((totalInventoryRetailValue - totalInventoryCostValue) / totalInventoryRetailValue) * 100).toFixed(1))
      : 0;

  // ---------------------------------------------------------------------------
  // 5. BRANCH COMPOSITE HEALTH & ANOMALY DIAGNOSTICS ALGORITHM
  // ---------------------------------------------------------------------------
  const diagnostics: BranchDiagnostic[] = branches.map(b => {
    const branchStockCount = products.reduce(
      (sum, p) => sum + safeNonNeg(p?.stocks?.[b.id], 0),
      0
    );
    const inventoryValueCost = products.reduce(
      (sum, p) => sum + safeNonNeg(p?.stocks?.[b.id], 0) * safeNonNeg(p?.costPrice, 0),
      0
    );
    const lowStockCount = products.filter(
      p => safeNonNeg(p?.stocks?.[b.id], 0) <= Math.max(1, safeNonNeg(p?.minStockLevel, 5))
    ).length;
    const outOfStockCount = products.filter(p => safeNonNeg(p?.stocks?.[b.id], 0) === 0).length;

    const branchDebtors = creditCustomers.filter(c => c && c.branchId === b.id);
    const creditTotal = branchDebtors.reduce((s, c) => s + safeNonNeg(c.totalOutstanding, 0), 0);

    const branchPlans = instalmentPlans.filter(p => p && p.branchId === b.id);
    const overduePlanList = branchPlans.filter(
      p => Array.isArray(p.schedules) && p.schedules.some(s => s && s.status === 'overdue')
    );
    const overdueInstalmentAmount = overduePlanList.reduce(
      (sum, plan) =>
        sum +
        (plan.schedules || [])
          .filter(s => s && s.status === 'overdue')
          .reduce((a, s) => a + safeNonNeg(s.amount, 0), 0),
      0
    );

    const branchReturnedCheques = cheques.filter(
      c => c && c.branchId === b.id && c.status === 'returned'
    ).length;
    const branchSales = sales.filter(s => s && s.branchId === b.id);
    const salesRevenue = branchSales.reduce((s, sale) => s + safeNonNeg(sale.total, 0), 0);

    // Algorithmic Risk Score (higher = worse)
    const stockRisk = lowStockCount * 11 + outOfStockCount * 16;
    const waraRisk = (overduePlanList.length / Math.max(1, branchPlans.length)) * 35;
    const creditRisk = creditTotal > 100000 ? 18 : creditTotal > 50000 ? 10 : 0;
    const chequeRisk = branchReturnedCheques * 15;

    const riskScore = Math.min(100, Math.round(stockRisk + waraRisk + creditRisk + chequeRisk));
    const healthScore = Math.max(0, 100 - riskScore);

    const primaryDrivers: string[] = [];
    if (lowStockCount > 0) {
      primaryDrivers.push(`${lowStockCount} SKUs at or below safety threshold (${outOfStockCount} out of stock)`);
    }
    if (creditTotal > 0) {
      const topDebtor = [...branchDebtors].sort((x, y) => y.totalOutstanding - x.totalOutstanding)[0];
      if (topDebtor) {
        primaryDrivers.push(
          `Rs. ${creditTotal.toLocaleString()} in credit (top: ${topDebtor.name}, Rs. ${topDebtor.totalOutstanding.toLocaleString()})`
        );
      }
    }
    if (overduePlanList.length > 0) {
      primaryDrivers.push(
        `${overduePlanList.length} overdue Wara contract(s) totaling Rs. ${overdueInstalmentAmount.toLocaleString()}`
      );
    }
    if (branchReturnedCheques > 0) {
      primaryDrivers.push(`${branchReturnedCheques} returned/bounced cheque(s) unresolved`);
    }
    if (primaryDrivers.length === 0) {
      primaryDrivers.push('Healthy stock depth and clean collection velocity');
    }

    return {
      branchId: b.id,
      branchName: b.name,
      address: b.address,
      manager: b.manager,
      stockCount: branchStockCount,
      inventoryValueCost,
      lowStockCount,
      outOfStockCount,
      creditTotal,
      activePlans: branchPlans.length,
      overduePlans: overduePlanList.length,
      overdueInstalmentAmount,
      returnedChequesCount: branchReturnedCheques,
      salesCount: branchSales.length,
      salesRevenue,
      riskScore,
      healthScore,
      primaryDrivers
    };
  });

  const sortedByRisk = [...diagnostics].sort((a, b) => b.riskScore - a.riskScore);
  const underperformingBranch = sortedByRisk[0] || null;
  const topPerformingBranch = sortedByRisk[sortedByRisk.length - 1] || null;

  // ---------------------------------------------------------------------------
  // 6. WORKING CAPITAL AFFORDABILITY & CASH-FLOW STRESS TEST ALGORITHM
  // ---------------------------------------------------------------------------
  const committedSupplierDebt = suppliers.reduce(
    (s, supp) => s + safeNonNeg(supp?.totalOutstanding, 0),
    0
  );
  const committedLiabilities = committedSupplierDebt; // Supplier AP already encompasses issued PO commitments
  const estimatedBankCapital = 450000; // Base commercial bank float
  // Expected collections weighted conservatively at 60% of near-term recoverable credit + Wara
  const expectedMonthlyCollections = Math.round((totalCreditReceivables * 0.45) + 125000);

  const totalLiquidAssets =
    currentCashInDrawer + estimatedBankCapital + riskAdjustedPdcInflows + expectedMonthlyCollections;

  const netSafeCapitalAvailable = Math.max(0, totalLiquidAssets - committedLiabilities);
  const purchaseDeficit = simulatedPurchaseAmount - netSafeCapitalAvailable;
  const canAffordCash = purchaseDeficit <= 0;
  const recommendedDownPayment = Math.round(simulatedPurchaseAmount * 0.25);
  const balanceToNegotiatePdc = simulatedPurchaseAmount - recommendedDownPayment;

  let affordabilityVerdict = '';
  if (canAffordCash) {
    affordabilityVerdict = `YES — Net safe capital buffer of Rs. ${netSafeCapitalAvailable.toLocaleString()} covers this Rs. ${simulatedPurchaseAmount.toLocaleString()} purchase in full.`;
  } else if (recommendedDownPayment <= currentCashInDrawer + estimatedBankCapital) {
    affordabilityVerdict = `PARTIAL / TERMS REQUIRED — Do NOT pay full cash (shortfall Rs. ${purchaseDeficit.toLocaleString()}). Negotiate 25% cash down (Rs. ${recommendedDownPayment.toLocaleString()}) and 30/60-day PDCs for Rs. ${balanceToNegotiatePdc.toLocaleString()}.`;
  } else {
    affordabilityVerdict = `HIGH LIQUIDITY RISK — Recover overdue receivables (Rs. ${totalOverdueInstalments.toLocaleString()} Wara + Rs. ${totalCreditReceivables.toLocaleString()} Naya) before committing to new debt.`;
  }

  // ---------------------------------------------------------------------------
  // 7. ACCOUNTANT DOUBLE-ENTRY WORKING CAPITAL & TAX/VAT AUDIT SUMMARY
  // ---------------------------------------------------------------------------
  const totalCurrentAssets =
    currentCashInDrawer +
    estimatedBankCapital +
    totalInventoryCostValue +
    totalCreditReceivables +
    totalPendingInflow;

  const totalCurrentLiabilities = committedSupplierDebt + totalPendingOutflow;
  const netWorkingCapital = totalCurrentAssets - totalCurrentLiabilities;
  const debtToAssetRatioPct =
    totalCurrentAssets > 0
      ? Number(((totalCurrentLiabilities / totalCurrentAssets) * 100).toFixed(1))
      : 0;

  // Estimate monthly turnover & 18% Sri Lankan VAT provision based on realized POS + collections
  const taxableSalesBasis =
    scopedSales.reduce((s, sale) => s + safeNonNeg(sale.total, 0), 0) + posCashCollected;
  const estimatedVatLiability = Math.round(taxableSalesBasis * 0.18);
  const drawerVariance = dailyDrawer
    ? safeNum(dailyDrawer.actualClosingCash, 0) - safeNum(dailyDrawer.expectedClosingCash, 0)
    : 0;

  return {
    computedAt: new Date().toISOString(),
    engineVersion: 'Mudalali-CalcEngine/2.4.0',
    cashFlow: {
      posCashCollected,
      creditCashCollected,
      instalmentCashCollected,
      clearedCustomerCheques,
      totalActuallyCollected,
      pettyCashExpenses,
      cashConversionRatePct,
      currentCashInDrawer
    },
    liquidityAndAffordability: {
      estimatedBankCapital,
      pendingReceivedPdcsRaw: totalPendingInflow,
      riskAdjustedPdcInflows,
      expectedMonthlyCollections,
      totalLiquidAssets,
      committedSupplierDebt,
      pendingIssuedPdcs: totalPendingOutflow,
      committedLiabilities,
      netSafeCapitalAvailable,
      simulatedPurchaseAmount,
      purchaseDeficit,
      canAffordCash,
      recommendedDownPayment,
      balanceToNegotiatePdc,
      affordabilityVerdict
    },
    debtors: {
      unpaidDebtorsCount: riskAssessments.length,
      totalCreditReceivables,
      overdueInstalmentsCount: overdueInstalmentsList.length,
      totalOverdueInstalments,
      returnedChequesCount: returnedCheques.length,
      returnedChequesValue,
      riskAssessments
    },
    marginsAndInventory: {
      totalInventoryCostValue,
      totalInventoryRetailValue,
      averageGrossMarginPct,
      lowStockSkuCount,
      totalSuggestedReorderCost,
      rankedProducts
    },
    branches: {
      diagnostics,
      underperformingBranch,
      topPerformingBranch
    },
    chequeProjection: {
      maturing7DaysInflow,
      maturing7DaysOutflow,
      net7DayChequeFlow,
      totalPendingInflow,
      totalPendingOutflow,
      returnedExposure: returnedChequesValue
    },
    accountingLedgerSummary: {
      totalCurrentAssets,
      totalCurrentLiabilities,
      netWorkingCapital,
      debtToAssetRatioPct,
      estimatedVatLiability,
      drawerVariance,
      auditStatus: Math.abs(drawerVariance) < 1 ? 'Balanced' : 'Variance Flagged'
    }
  };
}

/**
 * Backend POS Bill Verification & Margin Calculation Algorithm
 */
export function calculatePosBill(params: {
  items: CartItem[];
  discountAmount?: number;
  customerCreditLimit?: number;
  customerCurrentOutstanding?: number;
  paymentMethod?: string;
}) {
  const safeParams = params && typeof params === 'object' ? params : ({ items: [] } as Partial<typeof params>);
  const items: CartItem[] = Array.isArray(safeParams.items) ? safeParams.items : [];
  const discountAmount = safeNonNeg(safeParams.discountAmount, 0);
  const customerCreditLimit = safeNonNeg(safeParams.customerCreditLimit, 0);
  const customerCurrentOutstanding = safeNonNeg(safeParams.customerCurrentOutstanding, 0);
  const paymentMethod = typeof safeParams.paymentMethod === 'string' ? safeParams.paymentMethod : 'cash';

  let subtotal = 0;
  let itemDiscounts = 0;
  let totalCostOfGoods = 0;

  const lineBreakdown = items
    .filter(item => item && typeof item === 'object' && item.product && typeof item.product === 'object')
    .map(item => {
      const unitPrice = safeNonNeg(item.unitPrice, 0);
      const quantity = safeNonNeg(item.quantity, 0);
      const grossLine = unitPrice * quantity;
      const lineDiscount = Math.min(grossLine, safeNonNeg(item.discount, 0));
      const netLine = Math.max(0, grossLine - lineDiscount);
      const lineCogs = safeNonNeg(item.product?.costPrice, 0) * quantity;

      subtotal += grossLine;
      itemDiscounts += lineDiscount;
      totalCostOfGoods += lineCogs;

      return {
        productId: String(item.product.id || ''),
        code: String(item.product.code || ''),
        quantity,
        unitPrice,
        netLine,
        lineProfit: netLine - lineCogs
      };
    });

  const totalDiscount = itemDiscounts + Math.max(0, discountAmount);
  const netTotal = Math.max(0, subtotal - totalDiscount);
  const grossProfit = netTotal - totalCostOfGoods;
  const grossMarginPct = netTotal > 0 ? Number(((grossProfit / netTotal) * 100).toFixed(1)) : 0;

  let creditWarning: string | null = null;
  if (paymentMethod === 'credit' && customerCreditLimit > 0) {
    const projectedBalance = customerCurrentOutstanding + netTotal;
    if (projectedBalance > customerCreditLimit) {
      creditWarning = `Projected debt Rs. ${projectedBalance.toLocaleString()} exceeds customer credit limit of Rs. ${customerCreditLimit.toLocaleString()}`;
    }
  }

  return {
    subtotal,
    totalDiscount,
    netTotal,
    totalCostOfGoods,
    grossProfit,
    grossMarginPct,
    estimatedVatIncluded18Pct: Math.round((netTotal * 18) / 118),
    creditWarning,
    lineBreakdown
  };
}

/**
 * Backend Wara Potha (Hire Purchase) Amortization & Schedule Generator Algorithm
 */
export function calculateHirePurchaseSchedule(params: {
  cashPrice: number;
  downPayment: number;
  periodMonths: number;
  monthlyInterestRatePct?: number;
  startDate?: string;
}) {
  const safeParams = params && typeof params === 'object' ? params : ({} as any);
  const cashPrice = safeNonNeg(safeParams.cashPrice, 0);
  const rawDown = safeNonNeg(safeParams.downPayment, 0);
  const downPayment = Math.min(cashPrice, rawDown);
  const rawMonths = Math.round(safeNum(safeParams.periodMonths, 6));
  const periodMonths = Math.max(1, Math.min(60, rawMonths));
  const rawRate = safeNum(safeParams.monthlyInterestRatePct ?? 2.5, 2.5);
  const monthlyRate = Math.max(0, Math.min(25, rawRate)) / 100;

  const principalFinanced = Math.max(0, cashPrice - downPayment);
  const totalInterestCharge = Math.round(principalFinanced * monthlyRate * periodMonths);
  const totalHireBalance = principalFinanced + totalInterestCharge;
  const monthlyAmount =
    totalHireBalance > 0 ? Math.ceil(totalHireBalance / periodMonths / 50) * 50 : 0; // Round neatly to nearest Rs. 50
  const totalHirePrice = downPayment + monthlyAmount * periodMonths;
  const effectiveAnnualRatePct = Number((monthlyRate * 12 * 100).toFixed(1));

  const schedules = Array.from({ length: periodMonths }, (_, idx) => ({
    instalmentNumber: idx + 1,
    dueDate: addMonthsClampedIso(safeParams.startDate, idx + 1),
    amount: monthlyAmount,
    paidAmount: 0,
    status: 'pending' as const
  }));

  return {
    cashPrice,
    downPayment,
    principalFinanced,
    totalInterestCharge,
    monthlyAmount,
    totalHirePrice,
    effectiveAnnualRatePct,
    schedules
  };
}
