export type UnitStatus = 'VACANT' | 'OCCUPIED';
export type LeaseType = 'Rental' | 'Lease';
export type PaymentStatus =
  | 'Unpaid'
  | 'Partially Paid'
  | 'Partially Paid & Closed'
  | 'Paid & Closed';
export type PaymentMode = 'GPay' | 'PhonePe' | 'Credit' | 'Cash';
export type UtilityProvider = 'BESCOM' | 'TNEB';
export type EbCollectionMode = 'Unpaid' | 'Paid';
export type CommonEbMode = 'shared' | 'fixed' | 'exempt';

export interface PropertyHouse {
  property_id: string;
  property_name: string;
  address: string;
  total_floors: number;
  floors?: string[];
  common_eb_rr_number: string;
  common_eb_account_number?: string;
  water_rr_number?: string;
  water_rr_number2?: string;
  utility_provider: UtilityProvider;
}

export interface Unit {
  unit_id: string;
  property_id: string;
  unit_name: string;
  default_unit_name?: string;
  unit_type: string; // e.g., 2BHK, 1BHK, 1RK, 3BHK
  floor: string; // e.g., Ground Floor, 1st Floor, 2nd Floor, 3rd Floor
  eb_rr_number: string;
  eb_account_number?: string;
  water_rr_number: string;
  water_rr_number2?: string;
  base_rent?: number;
  security_deposit?: number;
  address?: string;
  status: UnitStatus;
  current_tenant_id: string | null;
  last_water_reading_1: number;
  last_water_reading_2: number;
}

export interface DeductionRow {
  id: string;
  deduction_reason: string;
  amount: number;
}

export interface TenantAgreementFile {
  name: string;
  mime_type: string;
  size_bytes: number;
  data_url: string;
  server_url?: string;
  uploaded_at: string;
}

export interface TenantRecord {
  id: string;
  property_id: string;
  unit_id: string;
  full_name: string;
  whatsapp_phone: string;
  email?: string;
  move_in_date: string;
  tenure_months: number;
  lease_end_date: string; // YYYY-MM-DD
  move_out_date: string | null;
  lease_type: LeaseType;
  monthly_rent: number; // agreed_rent
  security_deposit: number; // deposit_paid
  lease_deposit: number; // 0 if Rental
  monthly_maintenance_charge: number;
  common_eb_mode?: CommonEbMode;
  fixed_common_eb_amount?: number;
  water_charge: number;
  water_rate_custom?: boolean;
  initial_water_reading_1: number;
  initial_water_reading_2: number;
  is_active: boolean;
  agreement_file?: TenantAgreementFile | null;
  agreement_url?: string;
  deductions?: DeductionRow[];
  final_refundable_amount?: number;
}

export interface AdditionalChargeItem {
  id: string;
  charge_name: string;
  charge_amount: number;
}

// Strict Rule: ONE Building Maintenance Bill per Property per Month
export interface HouseMaintenanceBill {
  id: string;
  property_id: string;
  billing_month: string; // YYYY-MM (stored in Postgres as YYYY-MM-01)
  common_eb_amount: number;
  eb_receipt_url?: string;
  additional_charges: AdditionalChargeItem[];
  total_house_maintenance: number;
  updated_at: string;
}

export interface UtilityReading {
  id: string;
  property_id: string;
  unit_id: string;
  tenant_id?: string | null;
  billing_month: string; // YYYY-MM (stored in Postgres as YYYY-MM-01)
  eb_bill_amount: number;
  eb_bill_date?: string | null;
  eb_due_date?: string | null;
  eb_status?: EbCollectionMode;
  eb_paid_date?: string | null;
  eb_screenshot_url?: string;
  eb_paid_to_owner: boolean;
  prev_reading_1: number;
  curr_reading_1: number;
  prev_reading_2: number;
  curr_reading_2: number;
  net_consumption: number;
  water_rate: number;
  water_rate_custom?: boolean;
  water_bill_amount: number;
  water_screenshot_url?: string;
  captured_at: string;
}

export interface InvoicePaymentRecord {
  id: string;
  invoice_id: string;
  amount_paid: number;
  payment_mode: PaymentMode;
  paid_date: string; // YYYY-MM-DD
  status: Exclude<PaymentStatus, 'Unpaid'>;
  notes: string;
  created_at: string;
}

export interface InvoiceRecord {
  id: string;
  invoice_number?: string;
  property_id: string;
  property_name: string;
  unit_id: string;
  tenant_id: string;
  billing_month: string; // YYYY-MM (stored in Postgres as YYYY-MM-01)
  unit_name: string;
  unit_type: string;
  floor: string;
  tenant_name: string;
  whatsapp_phone: string;
  lease_type: LeaseType;
  rent_amount: number;
  tenant_cleaning_fee: number;
  building_maintenance_total: number;
  building_unit_count: number;
  building_maintenance_share: number;
  building_maintenance_items: Array<{ name: string; amount: number }>;
  eb_amount: number;
  eb_paid_to_owner: boolean;
  eb_collection_mode?: EbCollectionMode;
  eb_paid_date?: string | null;
  water_prev_1: number;
  water_curr_1: number;
  water_prev_2: number;
  water_curr_2: number;
  water_net_units: number;
  water_rate: number;
  water_rate_custom?: boolean;
  water_amount: number;
  carried_forward_balance: number;
  total_bill_value: number;
  total_payable_to_owner: number;
  amount_paid: number;
  balance_due: number;
  payment_status: PaymentStatus;
  payment_mode?: PaymentMode | null;
  payment_notes?: string;
  paid_date?: string | null;
  payment_history?: InvoicePaymentRecord[];
  is_locked: boolean;
  keb_account_id?: string;
  water_reference?: string;
  motor_bill_amount?: number;
  others_amount?: number;
  due_date?: string;
  generated_at: string;
  paid_at: string | null;
  closed_at: string | null;
}

export type AccessType = 'admin' | 'viewer';
export type AccountAccessStatus = 'active' | 'revoked';
export type UserRole = 'Admin' | 'Viewer';

export interface AuthSession {
  userId: string;
  fullName: string;
  email: string;
  mobileNumber: string;
  accessType: AccessType;
  accessStatus: AccountAccessStatus;
  authToken?: string;
  role: UserRole;
  username: string;
  loginMethod: 'password' | 'biometric';
  authenticatedAt: string;
}

export type AutoLockTimerMode = 'immediate' | '5m' | '15m' | '30m';

export interface AppSettings {
  merchant_name: string;
  owner_whatsapp_phone: string;
  last_synced_at: string | null;
  auto_lock_timer?: AutoLockTimerMode;
  master_admin_pin?: string;
}

export type SyncStatus = 'Synced' | 'Syncing...' | 'Offline/Error';

export type ExpenseCategory =
  | 'Plumbing / Repairs'
  | 'Painting & Maintenance'
  | 'Property Tax & Municipal'
  | 'Common Area EB / Water'
  | 'Cleaning & Security'
  | 'Other';

export interface ExpenseRecord {
  id: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  house_id: string; // property_id or 'OTHER'
  house_name: string;
  category: ExpenseCategory;
  description: string;
  amount: number;
  created_by: string;
}

export type WealthOwner = 'Common' | 'Mom' | 'Karthik';

export type FundPurposeCategory =
  | 'Property Construction'
  | 'Debt / Lease Settlement'
  | 'Investment / Savings'
  | 'Medical / Emergency'
  | 'Personal / Other';

export type WealthStatus = 'Active' | 'Settled';

export interface GoldLoanRecord {
  id: string;
  lender_name: string;
  account_number: string;
  owner: WealthOwner;
  purpose_category: FundPurposeCategory;
  purpose_note: string;
  gold_weight_grams: number;
  initial_principal: number;
  principal_amount: number;
  interest_rate_pct: number;
  monthly_interest: number;
  renewal_date: string; // YYYY-MM-DD
  status: WealthStatus;
  last_interest_paid_date?: string | null;
  updated_at?: string;
}

export interface ChitFundRecord {
  id: string;
  chit_name: string;
  account_number: string;
  organizer: string;
  owner: WealthOwner;
  purpose_category: FundPurposeCategory;
  purpose_note: string;
  total_value: number;
  monthly_installment: number;
  total_months: number;
  paid_months: number;
  total_paid: number;
  dividend_earned: number;
  is_prized: boolean;
  prized_amount?: number;
  next_due_date: string; // YYYY-MM-DD
  status: WealthStatus;
  updated_at?: string;
}

export type FamilyCapitalEntryType = 'Capital Put In' | 'Personal Borrowing';

export interface FamilyCapitalRecord {
  id: string;
  person_or_source: string;
  entry_type: FamilyCapitalEntryType;
  owner: WealthOwner;
  purpose_category: FundPurposeCategory;
  purpose_note: string;
  total_amount: number;
  remaining_amount: number;
  entry_date: string; // YYYY-MM-DD
  interest_rate_pct?: number;
  status: WealthStatus;
  updated_at?: string;
}

export interface LeaseAllocationRecord {
  tenant_id: string;
  owner: WealthOwner;
  purpose_category: FundPurposeCategory;
  purpose_note: string;
  updated_at?: string;
}

export interface EstateDataset {
  properties: PropertyHouse[];
  units: Unit[];
  tenants: TenantRecord[];
  houseMaintenanceBills: HouseMaintenanceBill[];
  utilityReadings: UtilityReading[];
  invoices: InvoiceRecord[];
  expenses: ExpenseRecord[];
  goldLoans?: GoldLoanRecord[];
  chitFunds?: ChitFundRecord[];
  familyCapital?: FamilyCapitalRecord[];
  leaseAllocations?: LeaseAllocationRecord[];
  settings: AppSettings;
}

export type AppView =
  | 'dashboard'
  | 'properties'
  | 'units'
  | 'tenants'
  | 'maintenance'
  | 'meters'
  | 'invoices'
  | 'expenses'
  | 'add-expense'
  | 'debt-capital'
  | 'announcements'
  | 'profile';
