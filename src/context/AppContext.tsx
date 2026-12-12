import React, { createContext, useContext, useState, useEffect, useRef, ReactNode } from 'react';
import { addMonthsClamped, createUniqueId } from '../utils/formatters';
import {
  Branch,
  BranchId,
  Product,
  CreditCustomer,
  InstalmentPlan,
  Cheque,
  Sale,
  StockTransfer,
  DailyExpense,
  DailyDrawer,
  Language,
  ThemeMode,
  ActiveTab,
  Supplier,
  PurchaseOrder,
  PurchaseOrderItem,
  SupplierPayment,
  UserProfile,
  UserRole,
  BackendAnalyticsReport,
  BusinessDataSnapshot
} from '../types';
import {
  INITIAL_BRANCHES,
  INITIAL_PRODUCTS,
  INITIAL_CREDIT_CUSTOMERS,
  INITIAL_INSTALMENT_PLANS,
  INITIAL_CHEQUES,
  INITIAL_DAILY_EXPENSES,
  INITIAL_SUPPLIERS
} from '../data/mockInitialData';

interface AppContextType {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  language: Language;
  setLanguage: (lang: Language) => void;
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  currentBranchId: 'all' | BranchId;
  setCurrentBranchId: (id: 'all' | BranchId) => void;
  branches: Branch[];
  products: Product[];
  creditCustomers: CreditCustomer[];
  instalmentPlans: InstalmentPlan[];
  cheques: Cheque[];
  sales: Sale[];
  stockTransfers: StockTransfer[];
  dailyExpenses: DailyExpense[];
  dailyDrawer: DailyDrawer;
  suppliers: Supplier[];
  
  // Actions
  recordSale: (sale: Omit<Sale, 'id' | 'invoiceNo' | 'timestamp'>) => Sale;
  recordCreditPayment: (customerId: string, amount: number, note?: string) => string;
  addCreditCustomer: (customer: Omit<CreditCustomer, 'id' | 'createdAt' | 'transactions' | 'totalOutstanding'>) => void;
  recordInstalmentPayment: (planId: string, scheduleIndex: number, amount: number, collector: string) => string;
  addInstalmentPlan: (plan: Omit<InstalmentPlan, 'id' | 'contractNo' | 'status' | 'schedules'>) => void;
  updateProductStock: (productId: string, branchId: BranchId, newQuantity: number) => void;
  updateProductMinStock: (productId: string, newMinLevel: number) => void;
  addProduct: (product: Omit<Product, 'id'>) => void;
  initiateStockTransfer: (fromBranch: BranchId, toBranch: BranchId, items: { productId: string; quantity: number }[], notes?: string) => void;
  completeStockTransfer: (transferId: string, receivedBy: string) => void;
  addCheque: (cheque: Omit<Cheque, 'id'>) => void;
  updateChequeStatus: (chequeId: string, status: Cheque['status'], account?: string) => void;
  addDailyExpense: (expense: Omit<DailyExpense, 'id' | 'timestamp'>) => void;
  closeDailyDrawer: (actualCash: number, closedBy: string) => void;
  reopenDailyDrawer: () => void;
  addSupplier: (supplier: Omit<Supplier, 'id' | 'totalPurchases' | 'totalOutstanding' | 'orders' | 'payments'>) => void;
  createPurchaseOrder: (po: {
    supplierId: string;
    branchId: BranchId;
    items: PurchaseOrderItem[];
    dueDate: string;
    notes?: string;
    addToStockImmediately?: boolean;
  }) => void;
  recordSupplierPayment: (
    supplierId: string,
    payment: {
      amount: number;
      paymentMethod: 'cash' | 'cheque' | 'bank_transfer';
      referenceNo: string;
      chequeNumber?: string;
      bankName?: string;
      note?: string;
      poId?: string;
    }
  ) => void;
  resetAllData: () => void;
  exportBusinessSnapshot: () => BusinessDataSnapshot;
  restoreBusinessSnapshot: (snapshot: BusinessDataSnapshot) => void;

  // View Modal state for instant receipts & previews
  activeReceipt: Sale | null;
  setActiveReceipt: (sale: Sale | null) => void;
  isDailyDrawerOpen: boolean;
  setIsDailyDrawerOpen: (open: boolean) => void;
  isTransferModalOpen: boolean;
  setIsTransferModalOpen: (open: boolean) => void;
  isAssistantModalOpen: boolean;
  setIsAssistantModalOpen: (open: boolean) => void;
  isBackupModalOpen: boolean;
  setIsBackupModalOpen: (open: boolean) => void;
  toast: { message: string; type: 'success' | 'error' | 'info' } | null;
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void;
  showBootScreen: boolean;
  setShowBootScreen: (show: boolean) => void;
  completeBoot: (lang: Language) => void;
  triggerBootScreen: () => void;

  // Profile Auth (Accountant & Mudalali)
  currentUser: UserProfile | null;
  authToken: string | null;
  isLoginScreenOpen: boolean;
  setIsLoginScreenOpen: (open: boolean) => void;
  loginWithProfile: (
    role: UserRole,
    options?: { pin?: string; quickDemoLogin?: boolean }
  ) => Promise<{ success: boolean; error?: string }>;
  completeBiometricSession: (profile: UserProfile, token: string, label?: string) => void;
  logoutProfile: () => void;

  // Backend Calculations & Algorithms Engine
  backendAnalytics: BackendAnalyticsReport | null;
  isAnalyticsSyncing: boolean;
  simulatedPurchaseAmount: number;
  setSimulatedPurchaseAmount: (amount: number) => void;
  refreshBackendAnalytics: (overridePurchaseAmount?: number) => Promise<void>;
}

const STORAGE_KEY = 'mudalali_sme_os_v1';

const DEFAULT_TRANSFERS: StockTransfer[] = [
  {
    id: 'tr-01',
    transferNo: 'TR-2026-0012',
    fromBranch: 'pettah',
    toBranch: 'kandy',
    items: [
      { productId: 'prod-2', productName: 'Innovex 43" Smart Android FHD LED TV', productCode: 'ELEC-TV-43', quantity: 4 }
    ],
    requestDate: '2026-11-06 09:30 AM',
    status: 'in-transit',
    dispatchedBy: 'M. M. Farook',
    notes: 'Dispatched via Fort Colombo train cargo'
  }
];

const DEFAULT_DRAWER: DailyDrawer = {
  branchId: 'pettah',
  date: '2026-11-07',
  openingCash: 50000,
  totalCashSales: 48500,
  totalCreditCollections: 35000,
  totalInstalmentCollections: 23000,
  totalCashExpenses: 3050,
  expectedClosingCash: 153450,
  actualClosingCash: 153450,
  discrepancy: 0,
  isClosed: false
};

const readStorageRaw = (key: string): string | null => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const readStorageJson = <T,>(key: string, fallback: T, requireArray = false): T => {
  try {
    const raw = readStorageRaw(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (requireArray && !Array.isArray(parsed)) return fallback;
    if (!parsed || typeof parsed !== 'object') return fallback;
    return parsed as T;
  } catch {
    return fallback;
  }
};

const writeStorage = (key: string, value: string): void => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota or iOS Private Browsing SecurityError
  }
};

const removeStorage = (key: string): void => {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
};

let refSequence = 100;
const nextRefSuffix = (digits: number): string => {
  refSequence = (refSequence + 1) % 900;
  const tail = String(Date.now()).slice(-Math.max(1, digits - 2));
  return `${tail}${String(refSequence).slice(-2)}`.slice(-digits);
};

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [language, setLanguageState] = useState<Language>(() => {
    const saved = readStorageRaw(`${STORAGE_KEY}_lang`);
    return (saved === 'si' || saved === 'ta' || saved === 'en') ? (saved as Language) : 'en';
  });
  const [showBootScreen, setShowBootScreen] = useState<boolean>(true);

  const [theme, setThemeState] = useState<ThemeMode>(() => {
    const saved = readStorageRaw(`${STORAGE_KEY}_theme`);
    if (saved === 'light' || saved === 'dark') return saved as ThemeMode;
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'dark';
  });

  const setTheme = (mode: ThemeMode) => {
    setThemeState(mode);
    writeStorage(`${STORAGE_KEY}_theme`, mode);
  };

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
    }
  }, [theme]);

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
    writeStorage(`${STORAGE_KEY}_lang`, lang);
  };

  const completeBoot = (lang: Language) => {
    setLanguage(lang);
    setShowBootScreen(false);
  };

  const triggerBootScreen = () => {
    setShowBootScreen(true);
  };

  const [currentBranchId, setCurrentBranchId] = useState<'all' | BranchId>('pettah');

  const [branches] = useState<Branch[]>(INITIAL_BRANCHES);
  const [products, setProducts] = useState<Product[]>(() =>
    readStorageJson(`${STORAGE_KEY}_products`, INITIAL_PRODUCTS, true)
  );
  const [creditCustomers, setCreditCustomers] = useState<CreditCustomer[]>(() =>
    readStorageJson(`${STORAGE_KEY}_credit_cust`, INITIAL_CREDIT_CUSTOMERS, true)
  );
  const [instalmentPlans, setInstalmentPlans] = useState<InstalmentPlan[]>(() =>
    readStorageJson(`${STORAGE_KEY}_instalment_plans`, INITIAL_INSTALMENT_PLANS, true)
  );
  const [cheques, setCheques] = useState<Cheque[]>(() =>
    readStorageJson(`${STORAGE_KEY}_cheques`, INITIAL_CHEQUES, true)
  );
  const [dailyExpenses, setDailyExpenses] = useState<DailyExpense[]>(() =>
    readStorageJson(`${STORAGE_KEY}_expenses`, INITIAL_DAILY_EXPENSES, true)
  );
  const [sales, setSales] = useState<Sale[]>(() =>
    readStorageJson(`${STORAGE_KEY}_sales`, [], true)
  );
  const [stockTransfers, setStockTransfers] = useState<StockTransfer[]>(() =>
    readStorageJson(`${STORAGE_KEY}_transfers`, DEFAULT_TRANSFERS, true)
  );
  const [suppliers, setSuppliers] = useState<Supplier[]>(() =>
    readStorageJson(`${STORAGE_KEY}_suppliers`, INITIAL_SUPPLIERS, true)
  );

  // Daily Drawer state
  const [dailyDrawer, setDailyDrawer] = useState<DailyDrawer>(() =>
    readStorageJson(`${STORAGE_KEY}_drawer`, DEFAULT_DRAWER, false)
  );

  // Modal controls
  const [activeReceipt, setActiveReceipt] = useState<Sale | null>(null);
  const [isDailyDrawerOpen, setIsDailyDrawerOpen] = useState(false);
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [isAssistantModalOpen, setIsAssistantModalOpen] = useState(false);
  const [isBackupModalOpen, setIsBackupModalOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Auth Profile state (Accountant & Mudalali) — Bearer token kept strictly in JS memory
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [isLoginScreenOpen, setIsLoginScreenOpen] = useState<boolean>(true);

  // Backend Analytics state
  const [backendAnalytics, setBackendAnalytics] = useState<BackendAnalyticsReport | null>(null);
  const [isAnalyticsSyncing, setIsAnalyticsSyncing] = useState<boolean>(false);
  const [simulatedPurchaseAmount, setSimulatedPurchaseAmount] = useState<number>(2000000);
  const analyticsSeqRef = useRef(0);
  const analyticsAbortRef = useRef<AbortController | null>(null);

  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3500);
  };

  useEffect(() => {
    removeStorage(`${STORAGE_KEY}_auth_token`);
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (analyticsAbortRef.current) analyticsAbortRef.current.abort();
    };
  }, []);

  // Verify active Bearer token if held in memory
  useEffect(() => {
    if (!authToken) return;
    fetch('/api/auth/verify', {
      headers: { Authorization: `Bearer ${authToken}` }
    })
      .then(res => (res.ok ? res.json() : null))
      .then(data => {
        if (data?.valid && data.profile) {
          setCurrentUser(data.profile);
        } else {
          setCurrentUser(null);
          setAuthToken(null);
          setIsLoginScreenOpen(true);
        }
      })
      .catch(() => {
        // Ignore transient offline errors
      });
  }, [authToken]);

  const loginWithProfile = async (
    role: UserRole,
    options?: { pin?: string; quickDemoLogin?: boolean }
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role,
          pin: options?.pin,
          quickDemoLogin: options?.quickDemoLogin
        })
      });
      const data = await response.json();
      if (response.ok && data.success && data.profile && data.token) {
        setCurrentUser(data.profile);
        setAuthToken(data.token);
        setIsLoginScreenOpen(false);
        showToast(
          `Signed in as ${data.profile.displayName} (${
            data.profile.role === 'accountant' ? 'Ledger & Audit Mode' : 'Executive Owner Mode'
          })`,
          'success'
        );
        return { success: true };
      }
      return { success: false, error: data.error || 'Authentication failed' };
    } catch {
      return { success: false, error: 'Unable to reach authentication server.' };
    }
  };

  const completeBiometricSession = (profile: UserProfile, token: string, label = 'FaceID / TouchID') => {
    setCurrentUser(profile);
    setAuthToken(token);
    setIsLoginScreenOpen(false);
    showToast(`Verified ${profile.displayName} via ${label}`, 'success');
  };

  const logoutProfile = () => {
    setCurrentUser(null);
    setAuthToken(null);
    removeStorage(`${STORAGE_KEY}_auth_user`);
    removeStorage(`${STORAGE_KEY}_auth_token`);
    setIsLoginScreenOpen(true);
    showToast('Signed out. Select Accountant or Mudalali profile.', 'info');
  };

  const refreshBackendAnalytics = async (overridePurchaseAmount?: number) => {
    const reqSeq = ++analyticsSeqRef.current;
    if (analyticsAbortRef.current) {
      analyticsAbortRef.current.abort();
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    analyticsAbortRef.current = controller;

    setIsAnalyticsSyncing(true);
    try {
      const response = await fetch('/api/analytics/compute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
        },
        signal: controller?.signal,
        body: JSON.stringify({
          branches,
          products,
          creditCustomers,
          instalmentPlans,
          cheques,
          sales,
          suppliers,
          dailyDrawer,
          dailyExpenses,
          simulatedPurchaseAmount: overridePurchaseAmount ?? simulatedPurchaseAmount,
          branchScope: currentBranchId
        })
      });
      if (response.ok && reqSeq === analyticsSeqRef.current) {
        const data = await response.json();
        if (data.ok && data.report && reqSeq === analyticsSeqRef.current) {
          setBackendAnalytics(data.report);
        }
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        console.error('Backend analytics sync failed:', err);
      }
    } finally {
      if (reqSeq === analyticsSeqRef.current) {
        setIsAnalyticsSyncing(false);
      }
    }
  };

  // Automatically re-compute backend calculations & algorithms when financial state changes
  useEffect(() => {
    const timer = setTimeout(() => {
      refreshBackendAnalytics();
    }, 120);
    return () => clearTimeout(timer);
  }, [
    products,
    creditCustomers,
    instalmentPlans,
    cheques,
    sales,
    suppliers,
    dailyDrawer,
    dailyExpenses,
    simulatedPurchaseAmount,
    currentBranchId
  ]);

  // Sync to LocalStorage safely
  useEffect(() => {
    writeStorage(`${STORAGE_KEY}_products`, JSON.stringify(products));
  }, [products]);
  useEffect(() => {
    writeStorage(`${STORAGE_KEY}_credit_cust`, JSON.stringify(creditCustomers));
  }, [creditCustomers]);
  useEffect(() => {
    writeStorage(`${STORAGE_KEY}_instalment_plans`, JSON.stringify(instalmentPlans));
  }, [instalmentPlans]);
  useEffect(() => {
    writeStorage(`${STORAGE_KEY}_cheques`, JSON.stringify(cheques));
  }, [cheques]);
  useEffect(() => {
    writeStorage(`${STORAGE_KEY}_expenses`, JSON.stringify(dailyExpenses));
  }, [dailyExpenses]);
  useEffect(() => {
    writeStorage(`${STORAGE_KEY}_sales`, JSON.stringify(sales));
  }, [sales]);
  useEffect(() => {
    writeStorage(`${STORAGE_KEY}_transfers`, JSON.stringify(stockTransfers));
  }, [stockTransfers]);
  useEffect(() => {
    writeStorage(`${STORAGE_KEY}_drawer`, JSON.stringify(dailyDrawer));
  }, [dailyDrawer]);
  useEffect(() => {
    writeStorage(`${STORAGE_KEY}_suppliers`, JSON.stringify(suppliers));
  }, [suppliers]);

  // Action: Record Sale (POS)
  const recordSale = (saleData: Omit<Sale, 'id' | 'invoiceNo' | 'timestamp'>): Sale => {
    const invoiceNumber = `INV-${nextRefSuffix(6)}`;
    const now = new Date();
    const timestamp = now.toLocaleDateString('en-GB') + ' ' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    const newSale: Sale = {
      ...saleData,
      id: createUniqueId('sale'),
      invoiceNo: invoiceNumber,
      timestamp
    };

    // 1. Deduct stock from selected branch
    setProducts(prevProducts =>
      prevProducts.map(prod => {
        const itemInSale = saleData.items.find(i => i.productId === prod.id);
        if (itemInSale) {
          const currentBranchStock = prod.stocks[saleData.branchId] || 0;
          return {
            ...prod,
            stocks: {
              ...prod.stocks,
              [saleData.branchId]: Math.max(0, currentBranchStock - itemInSale.quantity)
            }
          };
        }
        return prod;
      })
    );

    // 2. If Credit sale, update customer ledger (Naya Potha)
    if (saleData.paymentMethod === 'credit' && saleData.paymentDetails?.creditCustomerId) {
      setCreditCustomers(prev =>
        prev.map(c => {
          if (c.id === saleData.paymentDetails?.creditCustomerId) {
            const updatedOutstanding = c.totalOutstanding + saleData.total;
            return {
              ...c,
              totalOutstanding: updatedOutstanding,
              transactions: [
                {
                  id: createUniqueId('tx'),
                  date: new Date().toISOString().split('T')[0],
                  type: 'sale',
                  amount: saleData.total,
                  referenceNo: invoiceNumber,
                  note: `Invoice sale (${saleData.items.length} items)`,
                  balanceAfter: updatedOutstanding
                },
                ...c.transactions
              ]
            };
          }
          return c;
        })
      );
    }

    // 3. If Cheque sale, add to cheques register
    if (saleData.paymentMethod === 'cheque' && saleData.paymentDetails?.chequeNumber) {
      const newCheque: Cheque = {
        id: createUniqueId('chq'),
        chequeNumber: saleData.paymentDetails.chequeNumber,
        bank: (saleData.paymentDetails.chequeBank as Cheque['bank']) || 'Commercial Bank of Ceylon',
        branchName: 'Local Branch',
        amount: saleData.total,
        type: 'received',
        partyName: saleData.customerName || 'Walk-in Customer',
        partyPhone: saleData.customerPhone,
        receivedOrIssuedDate: new Date().toISOString().split('T')[0],
        maturityDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        status: 'pending',
        notes: `Received for invoice ${invoiceNumber}`,
        branchId: saleData.branchId
      };
      setCheques(prev => [newCheque, ...prev]);
    }

    // 4. Update Daily Drawer if cash sale
    if (saleData.paymentMethod === 'cash') {
      setDailyDrawer(prev => ({
        ...prev,
        totalCashSales: prev.totalCashSales + saleData.total,
        expectedClosingCash: prev.expectedClosingCash + saleData.total
      }));
    }

    setSales(prev => [newSale, ...prev]);
    setActiveReceipt(newSale);
    return newSale;
  };

  // Action: Record Credit Payment (Naya Potha)
  const recordCreditPayment = (customerId: string, amount: number, note?: string): string => {
    if (!Number.isFinite(amount) || amount <= 0) return '';
    const recNo = `REC-${nextRefSuffix(5)}`;
    setCreditCustomers(prev =>
      prev.map(c => {
        if (c.id === customerId) {
          const newBalance = Math.max(0, c.totalOutstanding - amount);
          return {
            ...c,
            totalOutstanding: newBalance,
            lastPaymentDate: new Date().toISOString().split('T')[0],
            transactions: [
              {
                id: createUniqueId('tx'),
                date: new Date().toISOString().split('T')[0],
                type: 'payment',
                amount,
                referenceNo: recNo,
                note: note || 'Cash settlement received',
                balanceAfter: newBalance
              },
              ...c.transactions
            ]
          };
        }
        return c;
      })
    );

    // Update Drawer cash
    setDailyDrawer(prev => ({
      ...prev,
      totalCreditCollections: prev.totalCreditCollections + amount,
      expectedClosingCash: prev.expectedClosingCash + amount
    }));
    return recNo;
  };

  // Action: Add new debtor to Credit Book
  const addCreditCustomer = (customer: Omit<CreditCustomer, 'id' | 'createdAt' | 'transactions' | 'totalOutstanding'>) => {
    const newCust: CreditCustomer = {
      ...customer,
      id: createUniqueId('cust'),
      createdAt: new Date().toISOString().split('T')[0],
      totalOutstanding: 0,
      transactions: []
    };
    setCreditCustomers(prev => [newCust, ...prev]);
  };

  // Action: Record instalment payment (Wara Potha)
  const recordInstalmentPayment = (planId: string, scheduleIndex: number, amount: number, collector: string): string => {
    if (!Number.isFinite(amount) || amount <= 0) return '';
    const receiptNo = `WR-${nextRefSuffix(4)}`;
    setInstalmentPlans(prev =>
      prev.map(plan => {
        if (plan.id === planId) {
          const newSchedules = [...plan.schedules];
          if (newSchedules[scheduleIndex]) {
            newSchedules[scheduleIndex] = {
              ...newSchedules[scheduleIndex],
              paidAmount: amount,
              paidDate: new Date().toISOString().split('T')[0],
              status: 'paid',
              receiptNo
            };
          }
          const allPaid = newSchedules.every(s => s.status === 'paid');
          return {
            ...plan,
            status: allPaid ? 'completed' : 'active',
            schedules: newSchedules
          };
        }
        return plan;
      })
    );

    setDailyDrawer(prev => ({
      ...prev,
      totalInstalmentCollections: prev.totalInstalmentCollections + amount,
      expectedClosingCash: prev.expectedClosingCash + amount
    }));
    return receiptNo;
  };

  // Action: Add new instalment plan (Hire purchase)
  const addInstalmentPlan = (plan: Omit<InstalmentPlan, 'id' | 'contractNo' | 'status' | 'schedules'>) => {
    const contractNo = `WARA-${plan.branchId.toUpperCase().slice(0, 2)}-${nextRefSuffix(4)}`;
    const schedules: InstalmentPlan['schedules'] = [];
    const safeMonths = Math.max(1, Math.min(120, Math.round(plan.periodMonths || 1)));

    for (let i = 1; i <= safeMonths; i++) {
      schedules.push({
        instalmentNumber: i,
        dueDate: addMonthsClamped(plan.startDate, i),
        amount: plan.monthlyAmount,
        paidAmount: 0,
        status: 'pending'
      });
    }

    const newPlan: InstalmentPlan = {
      ...plan,
      periodMonths: safeMonths,
      id: createUniqueId('hp'),
      contractNo,
      status: 'active',
      schedules
    };

    setInstalmentPlans(prev => [newPlan, ...prev]);

    // Down payment is collected in cash into daily drawer
    if (plan.downPayment > 0) {
      setDailyDrawer(prev => ({
        ...prev,
        totalInstalmentCollections: prev.totalInstalmentCollections + plan.downPayment,
        expectedClosingCash: prev.expectedClosingCash + plan.downPayment
      }));
    }
  };

  // Action: Update product stock
  const updateProductStock = (productId: string, branchId: BranchId, newQuantity: number) => {
    setProducts(prev =>
      prev.map(p => {
        if (p.id === productId) {
          return {
            ...p,
            stocks: {
              ...p.stocks,
              [branchId]: Math.max(0, newQuantity)
            }
          };
        }
        return p;
      })
    );
  };

  // Action: Update product minimum stock threshold
  const updateProductMinStock = (productId: string, newMinLevel: number) => {
    setProducts(prev =>
      prev.map(p => {
        if (p.id === productId) {
          return {
            ...p,
            minStockLevel: Math.max(1, newMinLevel)
          };
        }
        return p;
      })
    );
  };

  // Action: Add Product
  const addProduct = (product: Omit<Product, 'id'>) => {
    const newProduct: Product = {
      ...product,
      id: createUniqueId('prod')
    };
    setProducts(prev => [newProduct, ...prev]);
  };

  // Action: Inter-branch Stock Transfer
  const initiateStockTransfer = (fromBranch: BranchId, toBranch: BranchId, transferItems: { productId: string; quantity: number }[], notes?: string) => {
    if (fromBranch === toBranch) return;
    const validItems = transferItems.filter(i => i.quantity > 0);
    if (validItems.length === 0) return;

    const transferNo = `TR-${new Date().getFullYear()}-${nextRefSuffix(4)}`;
    const now = new Date();
    const requestDate = now.toLocaleDateString('en-GB') + ' ' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Deduct stock immediately from source branch
    setProducts(prev =>
      prev.map(p => {
        const itemToTransfer = validItems.find(i => i.productId === p.id);
        if (itemToTransfer) {
          const current = p.stocks[fromBranch] || 0;
          return {
            ...p,
            stocks: {
              ...p.stocks,
              [fromBranch]: Math.max(0, current - itemToTransfer.quantity)
            }
          };
        }
        return p;
      })
    );

    const fullItems = validItems.map(ti => {
      const p = products.find(prod => prod.id === ti.productId);
      return {
        productId: ti.productId,
        productName: p ? p.name : 'Item',
        productCode: p ? p.code : 'CODE',
        quantity: ti.quantity
      };
    });

    const newTransfer: StockTransfer = {
      id: createUniqueId('tr'),
      transferNo,
      fromBranch,
      toBranch,
      items: fullItems,
      requestDate,
      status: 'in-transit',
      dispatchedBy: currentUser?.displayName || 'Store Manager',
      notes
    };

    setStockTransfers(prev => [newTransfer, ...prev]);
  };

  // Action: Complete stock transfer
  const completeStockTransfer = (transferId: string, receivedBy: string) => {
    const tr = stockTransfers.find(t => t.id === transferId);
    if (!tr || tr.status !== 'in-transit') return;

    // Add items to target branch
    setProducts(prev =>
      prev.map(p => {
        const itemTransferred = tr.items.find(i => i.productId === p.id);
        if (itemTransferred) {
          const current = p.stocks[tr.toBranch] || 0;
          return {
            ...p,
            stocks: {
              ...p.stocks,
              [tr.toBranch]: current + itemTransferred.quantity
            }
          };
        }
        return p;
      })
    );

    setStockTransfers(prev =>
      prev.map(t => (t.id === transferId ? { ...t, status: 'received', receivedBy } : t))
    );
  };

  // Action: Cheques
  const addCheque = (cheque: Omit<Cheque, 'id'>) => {
    if (!Number.isFinite(cheque.amount) || cheque.amount <= 0) return;
    const newCheque: Cheque = {
      ...cheque,
      id: createUniqueId('chq')
    };
    setCheques(prev => [newCheque, ...prev]);
  };

  const updateChequeStatus = (chequeId: string, status: Cheque['status'], account?: string) => {
    setCheques(prev =>
      prev.map(chq => {
        if (chq.id === chequeId) {
          return {
            ...chq,
            status,
            depositAccount: account || chq.depositAccount
          };
        }
        return chq;
      })
    );
  };

  // Action: Daily Expenses
  const addDailyExpense = (expense: Omit<DailyExpense, 'id' | 'timestamp'>) => {
    if (!Number.isFinite(expense.amount) || expense.amount <= 0) return;
    const now = new Date();
    const timestamp = now.toLocaleDateString('en-GB') + ' ' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const newExpense: DailyExpense = {
      ...expense,
      id: createUniqueId('exp'),
      timestamp
    };
    setDailyExpenses(prev => [newExpense, ...prev]);

    // Deduct cash from drawer
    setDailyDrawer(prev => ({
      ...prev,
      totalCashExpenses: prev.totalCashExpenses + expense.amount,
      expectedClosingCash: prev.expectedClosingCash - expense.amount
    }));
  };

  const closeDailyDrawer = (actualCash: number, closedBy: string) => {
    if (!Number.isFinite(actualCash) || actualCash < 0) return;
    setDailyDrawer(prev => ({
      ...prev,
      actualClosingCash: actualCash,
      discrepancy: actualCash - prev.expectedClosingCash,
      isClosed: true,
      closedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      closedBy
    }));
  };

  const reopenDailyDrawer = () => {
    setDailyDrawer(prev => ({
      ...prev,
      isClosed: false,
      closedAt: undefined,
      closedBy: undefined
    }));
  };

  // Action: Supplier Management
  const addSupplier = (suppData: Omit<Supplier, 'id' | 'totalPurchases' | 'totalOutstanding' | 'orders' | 'payments'>) => {
    const newSupp: Supplier = {
      ...suppData,
      id: createUniqueId('supp'),
      totalPurchases: 0,
      totalOutstanding: 0,
      orders: [],
      payments: []
    };
    setSuppliers(prev => [newSupp, ...prev]);
    showToast(`Supplier ${suppData.companyName} added successfully!`, 'success');
  };

  const createPurchaseOrder = (poData: {
    supplierId: string;
    branchId: BranchId;
    items: PurchaseOrderItem[];
    dueDate: string;
    notes?: string;
    addToStockImmediately?: boolean;
  }) => {
    const poTotal = poData.items.reduce((sum, item) => sum + item.total, 0);
    const poNumber = `PO-${new Date().getFullYear()}-${nextRefSuffix(4)}`;
    const today = new Date().toISOString().split('T')[0];

    const targetSupplier = suppliers.find(s => s.id === poData.supplierId);
    const supplierName = targetSupplier ? targetSupplier.companyName : 'Supplier';

    const newPO: PurchaseOrder = {
      id: createUniqueId('po'),
      poNumber,
      supplierId: poData.supplierId,
      supplierName,
      date: today,
      dueDate: poData.dueDate,
      items: poData.items,
      totalAmount: poTotal,
      paidAmount: 0,
      status: 'received',
      branchId: poData.branchId,
      notes: poData.notes
    };

    // Update supplier records
    setSuppliers(prev =>
      prev.map(s => {
        if (s.id === poData.supplierId) {
          return {
            ...s,
            totalPurchases: s.totalPurchases + poTotal,
            totalOutstanding: s.totalOutstanding + poTotal,
            orders: [newPO, ...s.orders]
          };
        }
        return s;
      })
    );

    // Optionally increase inventory stocks in products
    if (poData.addToStockImmediately) {
      setProducts(prevProducts =>
        prevProducts.map(prod => {
          const itemInPO = poData.items.find(
            i => i.productId === prod.id || i.productName.toLowerCase().trim() === prod.name.toLowerCase().trim()
          );
          if (itemInPO) {
            const currentStock = prod.stocks[poData.branchId] || 0;
            return {
              ...prod,
              stocks: {
                ...prod.stocks,
                [poData.branchId]: currentStock + itemInPO.quantity
              }
            };
          }
          return prod;
        })
      );
    }

    showToast(`Purchase order ${poNumber} for Rs. ${poTotal.toLocaleString()} created!`, 'success');
  };

  const recordSupplierPayment = (
    supplierId: string,
    payment: {
      amount: number;
      paymentMethod: 'cash' | 'cheque' | 'bank_transfer';
      referenceNo: string;
      chequeNumber?: string;
      bankName?: string;
      note?: string;
      poId?: string;
    }
  ) => {
    if (!Number.isFinite(payment.amount) || payment.amount <= 0) return;
    const today = new Date().toISOString().split('T')[0];
    const newPayment: SupplierPayment = {
      id: createUniqueId('spay'),
      supplierId,
      date: today,
      amount: payment.amount,
      paymentMethod: payment.paymentMethod,
      referenceNo: payment.referenceNo,
      chequeNumber: payment.chequeNumber,
      bankName: payment.bankName,
      note: payment.note
    };

    setSuppliers(prev =>
      prev.map(s => {
        if (s.id === supplierId) {
          const newOutstanding = Math.max(0, s.totalOutstanding - payment.amount);
          let remainingToAllocate = payment.amount;
          const updatedOrders = s.orders.map(order => {
            if (payment.poId && order.id === payment.poId) {
              const updatedPaid = Math.min(order.totalAmount, order.paidAmount + payment.amount);
              return {
                ...order,
                paidAmount: updatedPaid,
                status: updatedPaid >= order.totalAmount ? ('paid' as const) : ('partial_paid' as const)
              };
            } else if (!payment.poId && remainingToAllocate > 0 && order.paidAmount < order.totalAmount) {
              const unpaid = order.totalAmount - order.paidAmount;
              const payThis = Math.min(remainingToAllocate, unpaid);
              remainingToAllocate -= payThis;
              const newPaid = order.paidAmount + payThis;
              return {
                ...order,
                paidAmount: newPaid,
                status: newPaid >= order.totalAmount ? ('paid' as const) : ('partial_paid' as const)
              };
            }
            return order;
          });

          return {
            ...s,
            totalOutstanding: newOutstanding,
            payments: [newPayment, ...s.payments],
            orders: updatedOrders
          };
        }
        return s;
      })
    );

    // If payment method is 'cash', deduct from daily drawer
    if (payment.paymentMethod === 'cash') {
      setDailyDrawer(prev => ({
        ...prev,
        totalCashExpenses: prev.totalCashExpenses + payment.amount,
        expectedClosingCash: prev.expectedClosingCash - payment.amount
      }));
    }

    // If payment method is 'cheque', record in Cheques register as issued cheque
    if (payment.paymentMethod === 'cheque' && payment.chequeNumber) {
      const supp = suppliers.find(s => s.id === supplierId);
      const newCheque: Cheque = {
        id: createUniqueId('chq'),
        chequeNumber: payment.chequeNumber,
        bank: (payment.bankName as Cheque['bank']) || 'Commercial Bank of Ceylon',
        branchName: 'City Office',
        amount: payment.amount,
        type: 'issued',
        partyName: supp ? `${supp.companyName} (Supplier)` : 'Supplier',
        partyPhone: supp?.phone,
        receivedOrIssuedDate: today,
        maturityDate: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        status: 'pending',
        notes: payment.note || `Issued payment to ${supp?.companyName || 'Supplier'}`,
        branchId: 'pettah'
      };
      setCheques(prev => [newCheque, ...prev]);
    }

    showToast(`Supplier payment of Rs. ${payment.amount.toLocaleString()} recorded!`, 'success');
  };

  const resetAllData = () => {
    removeStorage(`${STORAGE_KEY}_products`);
    removeStorage(`${STORAGE_KEY}_credit_cust`);
    removeStorage(`${STORAGE_KEY}_instalment_plans`);
    removeStorage(`${STORAGE_KEY}_cheques`);
    removeStorage(`${STORAGE_KEY}_expenses`);
    removeStorage(`${STORAGE_KEY}_sales`);
    removeStorage(`${STORAGE_KEY}_transfers`);
    removeStorage(`${STORAGE_KEY}_drawer`);
    removeStorage(`${STORAGE_KEY}_suppliers`);
    setProducts(INITIAL_PRODUCTS);
    setCreditCustomers(INITIAL_CREDIT_CUSTOMERS);
    setInstalmentPlans(INITIAL_INSTALMENT_PLANS);
    setCheques(INITIAL_CHEQUES);
    setDailyExpenses(INITIAL_DAILY_EXPENSES);
    setSuppliers(INITIAL_SUPPLIERS);
    setStockTransfers(DEFAULT_TRANSFERS);
    setDailyDrawer(DEFAULT_DRAWER);
    setSales([]);
    showToast('Demo business data reset to factory defaults.', 'info');
  };

  const exportBusinessSnapshot = (): BusinessDataSnapshot => ({
    products,
    creditCustomers,
    instalmentPlans,
    cheques,
    sales,
    stockTransfers,
    dailyExpenses,
    dailyDrawer,
    suppliers,
    settings: {
      currentBranchId,
      language,
      theme
    }
  });

  const restoreBusinessSnapshot = (snapshot: BusinessDataSnapshot) => {
    setProducts(snapshot.products);
    setCreditCustomers(snapshot.creditCustomers);
    setInstalmentPlans(snapshot.instalmentPlans);
    setCheques(snapshot.cheques);
    setSales(snapshot.sales);
    setStockTransfers(snapshot.stockTransfers);
    setDailyExpenses(snapshot.dailyExpenses);
    setDailyDrawer(snapshot.dailyDrawer);
    setSuppliers(snapshot.suppliers);
    if (snapshot.settings) {
      if (snapshot.settings.currentBranchId) {
        setCurrentBranchId(snapshot.settings.currentBranchId);
      }
      if (snapshot.settings.language) {
        setLanguage(snapshot.settings.language);
      }
      if (snapshot.settings.theme) {
        setTheme(snapshot.settings.theme);
      }
    }
    setActiveReceipt(null);
    showToast('Business data recovered cleanly from backup!', 'success');
  };

  return (
    <AppContext.Provider
      value={{
        activeTab,
        setActiveTab,
        language,
        setLanguage,
        theme,
        setTheme,
        toggleTheme,
        currentBranchId,
        setCurrentBranchId,
        branches,
        products,
        creditCustomers,
        instalmentPlans,
        cheques,
        sales,
        stockTransfers,
        dailyExpenses,
        dailyDrawer,
        suppliers,
        recordSale,
        recordCreditPayment,
        addCreditCustomer,
        recordInstalmentPayment,
        addInstalmentPlan,
        updateProductStock,
        updateProductMinStock,
        addProduct,
        initiateStockTransfer,
        completeStockTransfer,
        addCheque,
        updateChequeStatus,
        addDailyExpense,
        closeDailyDrawer,
        reopenDailyDrawer,
        addSupplier,
        createPurchaseOrder,
        recordSupplierPayment,
        resetAllData,
        exportBusinessSnapshot,
        restoreBusinessSnapshot,
        activeReceipt,
        setActiveReceipt,
        isDailyDrawerOpen,
        setIsDailyDrawerOpen,
        isTransferModalOpen,
        setIsTransferModalOpen,
        isAssistantModalOpen,
        setIsAssistantModalOpen,
        isBackupModalOpen,
        setIsBackupModalOpen,
        toast,
        showToast,
        showBootScreen,
        setShowBootScreen,
        completeBoot,
        triggerBootScreen,
        currentUser,
        authToken,
        isLoginScreenOpen,
        setIsLoginScreenOpen,
        loginWithProfile,
        completeBiometricSession,
        logoutProfile,
        backendAnalytics,
        isAnalyticsSyncing,
        simulatedPurchaseAmount,
        setSimulatedPurchaseAmount,
        refreshBackendAnalytics
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
