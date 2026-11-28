import { NativeModules, Platform } from 'react-native';

type NativeStatus = {
  state: string;
  authorized: boolean;
  detail?: string;
  nativeLibraryReady?: boolean;
  storageChannelReady?: boolean;
  storageChatId?: string;
  codeType?: string;
  nextCodeType?: string;
};
type Native = {
  getStatus(): Promise<NativeStatus>;
  checkExactAlarmPermission(): Promise<boolean>;
  openExactAlarmSettings(): Promise<boolean>;
  setTdlibParameters(apiId: number, apiHash: string): Promise<unknown>;
  sendPhoneNumber(phone: string): Promise<unknown>;
  checkAuthenticationCode(code: string): Promise<unknown>;
  checkAuthenticationPassword(password: string): Promise<unknown>;
  resendAuthenticationCode(): Promise<unknown>;
  getAccountInfo(): Promise<TelegramAccount>;
  createStorageChannel(title: string): Promise<{ chatId: string; title: string }>;
  setStorageChannel(chatId: string): Promise<boolean>;
  listFiles(folderPath: string, limit: number): Promise<TelegramFile[]>;
  uploadFile(localPath: string, fileName: string, folderPath: string): Promise<{ messageId: string; name: string; path: string }>;
  createFolder(name: string, parentPath: string): Promise<unknown>;
  deleteMessage(messageId: string): Promise<unknown>;
  downloadFile(fileId: number): Promise<{ path: string; isDownloadingCompleted: boolean }>;
  renameMessage(messageId: string, newName: string, folderPath: string): Promise<unknown>;
};
export type TelegramFile = { messageId: string; name: string; path: string; kind: 'file' | 'folder'; fileId: number; mimeType: string; size: number };
export type TelegramAuthStatus = NativeStatus;
export type TelegramAccount = { firstName: string; lastName: string; phoneNumber: string; username?: string };

function native(): Native {
  if (Platform.OS !== 'android') throw new Error('Telegram TDLib storage is currently supported on Android only.');
  const bridge = NativeModules.PattuVaultTelegram as Native | undefined;
  if (!bridge) throw new Error('PattuVault Telegram native module is missing. Rebuild the Android app after applying the native backend patch.');
  return bridge;
}
export const telegramStorage = {
  getStatus: () => native().getStatus(),
  checkExactAlarmPermission: () => native().checkExactAlarmPermission(),
  openExactAlarmSettings: () => native().openExactAlarmSettings(),
  configure: (apiId: number, apiHash: string) => {
    if (!Number.isInteger(apiId) || apiId <= 0) throw new Error('Telegram API ID must be a positive integer.');
    if (!/^[\da-f]{32}$/i.test(apiHash.trim())) throw new Error('Telegram API Hash must contain 32 hexadecimal characters.');
    return native().setTdlibParameters(apiId, apiHash.trim());
  },
  submitPhone: (phone: string) => native().sendPhoneNumber(phone),
  submitCode: (code: string) => native().checkAuthenticationCode(code),
  submitPassword: (password: string) => native().checkAuthenticationPassword(password),
  resendCode: () => native().resendAuthenticationCode(),
  getAccountInfo: () => native().getAccountInfo(),
  createStorageChannel: (title = 'PattuVault Private Storage') => native().createStorageChannel(title),
  setStorageChannel: (chatId: string) => native().setStorageChannel(chatId),
  listFiles: (folderPath = '', limit = 100) => native().listFiles(folderPath, limit),
  uploadFile: (localPath: string, fileName: string, folderPath = '') => native().uploadFile(localPath, fileName, folderPath),
  createFolder: (name: string, parentPath = '') => native().createFolder(name, parentPath),
  deleteMessage: (messageId: string) => native().deleteMessage(messageId),
  downloadFile: (fileId: number) => native().downloadFile(fileId),
  renameMessage: (messageId: string, newName: string, folderPath = '') => native().renameMessage(messageId, newName, folderPath),
};
