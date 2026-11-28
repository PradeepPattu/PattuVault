export type TaskCategory = 'general' | 'call' | 'pay' | 'meeting';
export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly';

export interface Task {
  id: string;
  title: string;
  note?: string;
  category: TaskCategory;
  phone?: string;
  contactName?: string;
  dueAt: string; // ISO
  recurrence: Recurrence;
  done: boolean;
  doneAt?: string;
  notifId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MoneyPayment { id: string; amount: number; date: string; note?: string }
export interface MoneyEntry {
  id: string;
  person: string;
  kind: 'lent' | 'borrowed';
  amount: number;
  date: string;
  dueDate?: string;
  note?: string;
  payments: MoneyPayment[];
  createdAt: string;
  updatedAt: string;
}

export type VaultCategory = 'social' | 'banking' | 'work' | 'shopping' | 'other';
export interface VaultEntry {
  id: string;
  title: string;
  username: string;
  password: string;
  url?: string;
  notes?: string;
  category: VaultCategory;
  favorite: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DriveAccount {
  id: string; // Google subject
  email: string;
  name?: string;
  picture?: string;
  primary: boolean;
  needsReauth?: boolean;
}

export type AiProvider = 'gemini' | 'openai' | 'anthropic';
export interface Settings {
  biometric: boolean;
  lockTimeoutSec: number;
  blockScreenshots: boolean;
  autoBackup: boolean;
  lastBackupAt?: string;
  lastBackupEmail?: string;
  aiProvider: AiProvider;
  aiModels: Record<AiProvider, string>;
  aiShareContext: boolean;
}

export interface Profile {
  name: string;
  email: string;
  picture?: string;
  googleSub?: string;
  authProvider?: 'google' | 'telegram';
  telegramPhone?: string;
  telegramUsername?: string;
}

export interface BackupData {
  format: 'PATTUVAULT_BACKUP';
  version: 2;
  createdAt: string;
  profileName: string;
  tasks: Task[];
  money: MoneyEntry[];
  vault: VaultEntry[];
}
