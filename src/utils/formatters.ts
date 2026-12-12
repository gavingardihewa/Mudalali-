import { Language } from '../types';

export const formatLKR = (amount: number, showDecimal: boolean = false): string => {
  const safeAmount = typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-LK', {
    style: 'currency',
    currency: 'LKR',
    minimumFractionDigits: showDecimal ? 2 : 0,
    maximumFractionDigits: showDecimal ? 2 : 0
  })
    .format(safeAmount)
    .replace('LKR', 'Rs.');
};

let idSequence = 0;

export const createUniqueId = (prefix: string): string => {
  idSequence = (idSequence + 1) % 100000;
  return `${prefix}-${Date.now()}-${idSequence}`;
};

export const addMonthsClamped = (startDateStr: string, monthsToAdd: number): string => {
  const parsed = /^\d{4}-\d{2}-\d{2}/.test(startDateStr)
    ? new Date(`${startDateStr.slice(0, 10)}T00:00:00.000Z`)
    : new Date(startDateStr);
  const base = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  const day = base.getUTCDate();

  const targetMonthIndex = month + monthsToAdd;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, daysInTargetMonth);

  return new Date(Date.UTC(targetYear, normalizedMonth, clampedDay)).toISOString().split('T')[0];
};

export const copyTextToClipboard = async (text: string): Promise<boolean> => {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for iOS Safari / Android WebView / restricted iframes
  }
  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
};

export const cleanPhoneForWhatsApp = (phone: string): string => {
  // Strip non-digits
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('94')) {
    return digits;
  }
  if (digits.startsWith('0')) {
    return '94' + digits.slice(1);
  }
  return '94' + digits;
};

export const getSinhalaReminderText = (customerName: string, amount: number, dueDate: string, storeName: string): string => {
  return `ගෞරවනීය ${customerName} මහතාණනි / මියනි,\n\nඔබගේ ${storeName} ආයතනයේ ගිණුමේ හිඟ මුදල වන රු. ${amount.toLocaleString('en-US')} ගෙවීමේ දින නියමය ${dueDate} වේ.\nකරුණාකර හැකි ඉක්මණින් ගෙවීම සිදු කර අපට සහය වන්න.\n\nස්තූතියි!\n${storeName}`;
};

export const getSinglishReminderText = (customerName: string, amount: number, dueDate: string, storeName: string): string => {
  return `Gaurawanwitha ${customerName},\nObage ${storeName} aayathanaye higa mudala wana Rs. ${amount.toLocaleString('en-US')} gewiya yuthu dhinaya ${dueDate} we. Karunakarala adha dhinaye ho lagama shaakawata paminila gewima sidhu karanna.\n\nSthuthi!\n${storeName}`;
};

export const getEnglishReminderText = (customerName: string, amount: number, dueDate: string, storeName: string): string => {
  return `Dear ${customerName},\nThis is a gentle payment reminder from ${storeName}. Your outstanding instalment/credit balance of Rs. ${amount.toLocaleString('en-US')} is due on ${dueDate}. Kindly arrange the settlement at your earliest convenience.\n\nThank you,\n${storeName}`;
};

export const getTamilReminderText = (customerName: string, amount: number, dueDate: string, storeName: string): string => {
  return `அன்பார்ந்த ${customerName} அவர்களுக்கு,\n\nஉங்கள் ${storeName} நிறுவன கணக்கின் நிலுவைத் தொகையான ரூ. ${amount.toLocaleString('en-US')} செலுத்துவதற்கான இறுதித் திகதி ${dueDate} ஆகும்.\nதயவுசெய்து விரைவில் பணத்தைச் செலுத்தி ஒத்துழைப்பு வழங்குமாறு அன்புடன் கேட்டுக்கொள்கிறோம்.\n\nநன்றி!\n${storeName}`;
};

export const getCustomerReminderText = (
  lang: Language | 'singlish',
  customerName: string,
  amount: number,
  dueDate: string,
  storeName: string
): string => {
  if (lang === 'si') return getSinhalaReminderText(customerName, amount, dueDate, storeName);
  if (lang === 'ta') return getTamilReminderText(customerName, amount, dueDate, storeName);
  if (lang === 'singlish') return getSinglishReminderText(customerName, amount, dueDate, storeName);
  return getEnglishReminderText(customerName, amount, dueDate, storeName);
};

export interface PaymentReceiptMessageParams {
  lang: Language | 'singlish';
  customerName: string;
  amountPaid: number;
  remainingBalance: number;
  receiptNo: string;
  paidDate: string;
  storeName: string;
  itemOrNote?: string;
}

export const getPaymentReceiptText = ({
  lang,
  customerName,
  amountPaid,
  remainingBalance,
  receiptNo,
  paidDate,
  storeName,
  itemOrNote
}: PaymentReceiptMessageParams): string => {
  const paidStr = `Rs. ${Math.max(0, amountPaid).toLocaleString('en-US')}`;
  const balStr =
    remainingBalance <= 0
      ? lang === 'si'
        ? 'සම්පූර්ණයෙන් ගෙවා ඇත (Rs. 0)'
        : lang === 'ta'
        ? 'முழுமையாக செலுத்தப்பட்டது (Rs. 0)'
        : 'Settled in Full (Rs. 0)'
      : `Rs. ${Math.max(0, remainingBalance).toLocaleString('en-US')}`;

  if (lang === 'si') {
    return `ගෞරවනීය ${customerName} මහතාණනි / මියනි,\n\n*නිල ගෙවීම් රිසිට්පත (${receiptNo})*\nගෙවූ මුදල: රු. ${Math.max(0, amountPaid).toLocaleString('en-US')}\nදිනය: ${paidDate}${itemOrNote ? `\nවිස්තරය: ${itemOrNote}` : ''}\nඉතිරි හිඟ මුදල: ${balStr}\n\nඅප හා ගනුදෙනු කිරීම ගැන ස්තූතියි!\n${storeName}`;
  }
  if (lang === 'ta') {
    return `அன்பார்ந்த ${customerName} அவர்களுக்கு,\n\n*அதிகாரப்பூர்வ பணம் செலுத்திய ரசீது (${receiptNo})*\nசெலுத்திய தொகை: ரூ. ${Math.max(0, amountPaid).toLocaleString('en-US')}\nதிகதி: ${paidDate}${itemOrNote ? `\nவிபரம்: ${itemOrNote}` : ''}\nமீதி நிலுவை: ${balStr}\n\nஎங்களுடன் வியாபாரம் செய்தமைக்கு நன்றி!\n${storeName}`;
  }
  if (lang === 'singlish') {
    return `Gaurawanwitha ${customerName},\n*Official Receipt (${receiptNo})*\nGewwa mudala: ${paidStr}\nDhinaya: ${paidDate}${itemOrNote ? `\nWisthara: ${itemOrNote}` : ''}\nIthiri higa mudala: ${balStr}\n\nSthuthi!\n${storeName}`;
  }
  return `Dear ${customerName},\n\n*Official Payment Receipt (${receiptNo})*\nAmount Received: ${paidStr}\nDate: ${paidDate}${itemOrNote ? `\nDetails: ${itemOrNote}` : ''}\nRemaining Balance: ${balStr}\n\nThank you for your prompt payment!\n${storeName}`;
};

export const TRANSLATIONS: Record<Language, Record<string, string>> = {
  en: {
    dashboard: 'Dashboard',
    pos: 'Point of Sale',
    naya: 'Credit Book (Naya)',
    wara: 'Instalment Book (Wara)',
    inventory: 'Physical Stock',
    cheques: 'Cheques & PDCs',
    transfers: 'Branch Transfers',
    drawer: 'Day-End Drawer',
    allBranches: 'All Branches (Consolidated)',
    todaySales: "Today's Total Sales",
    cashInHand: 'Cash in Drawer',
    outstandingCredit: 'Total Outstanding Credit',
    overdueInstalments: 'Overdue Instalments',
    chequesMaturing: 'Cheques Maturing Soon',
    lowStockNotice: 'Low Stock Alerts',
    searchPlaceholder: 'Search products by name or code...',
    addToCart: 'Add to Bill',
    checkout: 'Complete Sale',
    recordPayment: 'Record Payment',
    newDebtor: 'New Credit Customer',
    newPlan: 'New Instalment Plan',
    transferStock: 'Transfer Stock',
    addStock: 'Adjust Stock',
    reminder: 'WhatsApp Reminder'
  },
  si: {
    dashboard: 'පාලක පුවරුව',
    pos: 'කඩේ බිල (POS)',
    naya: 'ණය පොත (Naya Potha)',
    wara: 'වාරික පොත (Wara Potha)',
    inventory: 'භාණ්ඩ තොගය',
    cheques: 'චෙක්පත් (PDC)',
    transfers: 'ශාඛා මාරු',
    drawer: 'දවසේ මුදල් පෙට්ටිය',
    allBranches: 'සියලු ශාඛා එක්ව (Consolidated)',
    todaySales: 'අද දින මුළු ආදායම',
    cashInHand: 'ලාච්චුවේ මුදල්',
    outstandingCredit: 'ලැබිය යුතු මුළු ණය',
    overdueInstalments: 'ප්‍රමාද වූ වාරික',
    chequesMaturing: 'ළඟදීම මුදල් වන චෙක්පත්',
    lowStockNotice: 'අඩු තොග අනතුරු ඇඟවීම්',
    searchPlaceholder: 'භාණ්ඩ නම හෝ කේතය සොයන්න...',
    addToCart: 'බිලට එක්කරන්න',
    checkout: 'බිල අවසන් කරන්න',
    recordPayment: 'මුදල් ලබාගැනීම',
    newDebtor: 'නව ණය ගැතියා',
    newPlan: 'නව වාරික සැලැස්ම',
    transferStock: 'තොග යවන්න',
    addStock: 'තොග වෙනස් කරන්න',
    reminder: 'වට්ස්ඇප් මතක්කිරීම'
  },
  ta: {
    dashboard: 'டாஷ்போர்டு',
    pos: 'விற்பனை முனை (POS)',
    naya: 'கடன் புத்தகம் (Naya)',
    wara: 'தவணை முறை (Wara)',
    inventory: 'பொருட்கள் இருப்பு',
    cheques: 'காசோலைகள் (PDC)',
    transfers: 'கிளை மாற்றங்கள்',
    drawer: 'தினசரி பணப் பெட்டி',
    allBranches: 'அனைத்து கிளைகள்',
    todaySales: 'இன்றைய மொத்த விற்பனை',
    cashInHand: 'கையிருப்பு பணம்',
    outstandingCredit: 'பாக்கி கடன் தொகை',
    overdueInstalments: 'நிலுவை தவணைகள்',
    chequesMaturing: 'முதிர்வு காசோலைகள்',
    lowStockNotice: 'குறைந்த இருப்பு எச்சரிக்கை',
    searchPlaceholder: 'பொருட்களை தேடவும்...',
    addToCart: 'பில்லில் சேர்',
    checkout: 'பில் முடிக்கவும்',
    recordPayment: 'பணம் பதிவு செய்',
    newDebtor: 'புதிய கடன் வாடிக்கையாளர்',
    newPlan: 'புதிய தவணை திட்டம்',
    transferStock: 'பங்கு மாற்றம்',
    addStock: 'இருப்பு திருத்தவும்',
    reminder: 'வாட்ஸ்அப் நினைவூட்டல்'
  }
};
