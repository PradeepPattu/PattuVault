import { NativeEventEmitter, NativeModules, Platform } from 'react-native';

type NativeStatus = {
  state: string;
  authorized: boolean;
  detail?: string;
  nativeLibraryReady?: boolean;
  hasSavedConfig?: boolean;
  storageChannelReady?: boolean;
  storageChatId?: string;
  codeType?: string;
  nextCodeType?: string;
};

export type TelegramFileEvent = {
  fileId: number;
  size: number;
  expectedSize: number;
  localPath: string;
  isDownloadingActive: boolean;
  isDownloadingCompleted: boolean;
  downloadedPrefixSize: number;
  downloadedSize: number;
  remoteId: string;
  uniqueId: string;
  isUploadingActive: boolean;
  isUploadingCompleted: boolean;
  uploadedSize: number;
};

export type TelegramSendSucceededEvent = {
  oldMessageId: string;
  messageId: string;
  chatId: string;
  date: number;
  fileId: number;
  remoteId: string;
  uniqueId: string;
  mimeType: string;
  size: number;
  thumbFileId: number;
  thumbPath: string;
};

export type TelegramSendFailedEvent = {
  oldMessageId: string;
  chatId: string;
  errorCode: number;
  errorMessage: string;
};

export type TelegramChannelMessage = {
  messageId: string;
  date: number;
  caption: string;
  fileId: number;
  remoteId: string;
  uniqueId: string;
  fileName: string;
  mimeType: string;
  size: number;
  localPath: string;
  isDownloadingCompleted: boolean;
  thumbFileId: number;
  thumbLocalPath: string;
};

export type StorageChannelInfo = {
  ready: boolean;
  chatId?: string;
  title: string;
  isPrivate?: boolean;
  memberCount?: number;
  created?: boolean;
};

type Native = {
  getStatus(): Promise<NativeStatus>;
  setOnline?(online: boolean): Promise<boolean>;
  checkExactAlarmPermission(): Promise<boolean>;
  openExactAlarmSettings(): Promise<boolean>;
  setTdlibParameters(apiId: number, apiHash: string): Promise<unknown>;
  sendPhoneNumber(phone: string): Promise<unknown>;
  checkAuthenticationCode(code: string): Promise<unknown>;
  checkAuthenticationPassword(password: string): Promise<unknown>;
  resendAuthenticationCode(): Promise<unknown>;
  getAccountInfo(): Promise<TelegramAccount>;
  logout(): Promise<boolean>;
  getStorageChannelInfo(): Promise<StorageChannelInfo>;
  ensureStorageChannel(title: string): Promise<StorageChannelInfo>;
  createStorageChannel(title: string): Promise<StorageChannelInfo>;
  setStorageChannel(chatId: string): Promise<boolean>;
  listChannelMessages(fromMessageId: string, limit: number): Promise<{ messages: TelegramChannelMessage[]; nextFromMessageId: string }>;
  listFiles(folderPath: string, limit: number): Promise<TelegramFile[]>;
  uploadCloudFile(localPath: string, captionText: string, thumbPath: string | null, thumbWidth: number, thumbHeight: number): Promise<{ tempMessageId: string; fileId: number; thumbFileId: number }>;
  uploadFile(localPath: string, fileName: string, folderPath: string): Promise<{ messageId: string; name: string; path: string }>;
  sendTextMessage(text: string): Promise<{ messageId: string }>;
  createFolder(name: string, parentPath: string): Promise<unknown>;
  cancelUpload(tempMessageId: string): Promise<unknown>;
  deleteMessage(messageId: string): Promise<unknown>;
  deleteMessages?(messageIds: string[]): Promise<unknown>;
  downloadFile(fileId: number): Promise<TelegramFileEvent>;
  pauseDownload(fileId: number): Promise<unknown>;
  getFileInfo(fileId: number): Promise<TelegramFileEvent>;
  getRemoteFile(remoteFileId: string): Promise<TelegramFileEvent>;
  updateMessageCaption(messageId: string, captionText: string): Promise<unknown>;
  renameMessage(messageId: string, newName: string, folderPath: string): Promise<unknown>;
};

export type TelegramFile = { messageId: string; name: string; path: string; kind: 'file' | 'folder'; fileId: number; mimeType: string; size: number };
export type TelegramAuthStatus = NativeStatus;
export type TelegramAccount = { userId?: string; firstName: string; lastName: string; phoneNumber: string; username?: string };

function native(): Native {
  if (Platform.OS !== 'android') throw new Error('Telegram TDLib storage is currently supported on Android only.');
  const bridge = NativeModules.PattuVaultTelegram as Native | undefined;
  if (!bridge) throw new Error('PattuVault Telegram native module is missing. Rebuild the Android app.');
  return bridge;
}

const emitter = Platform.OS === 'android' && NativeModules.PattuVaultTelegram
  ? new NativeEventEmitter(NativeModules.PattuVaultTelegram)
  : null;

export const telegramStorage = {
  getStatus: () => native().getStatus(),
  setOnline: (online: boolean) =>
    Platform.OS === 'android' && NativeModules.PattuVaultTelegram?.setOnline
      ? native().setOnline!(online)
      : Promise.resolve(true),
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
  logout: () => (Platform.OS === 'android' && NativeModules.PattuVaultTelegram ? native().logout() : Promise.resolve(true)),
  getStorageChannelInfo: () => native().getStorageChannelInfo(),
  ensureStorageChannel: (title = 'PattuVault Storage') => native().ensureStorageChannel(title),
  createStorageChannel: (title = 'PattuVault Storage') => native().ensureStorageChannel(title),
  setStorageChannel: (chatId: string) => native().setStorageChannel(chatId),
  listChannelMessages: (fromMessageId = '0', limit = 100) => native().listChannelMessages(fromMessageId, limit),
  listFiles: (folderPath = '', limit = 100) => native().listFiles(folderPath, limit),
  uploadCloudFile: (localPath: string, captionText: string, thumbPath: string | null = null, thumbWidth = 0, thumbHeight = 0) =>
    native().uploadCloudFile(localPath, captionText, thumbPath, thumbWidth, thumbHeight),
  uploadFile: (localPath: string, fileName: string, folderPath = '') => native().uploadFile(localPath, fileName, folderPath),
  sendTextMessage: (text: string) => native().sendTextMessage(text),
  createFolder: (name: string, parentPath = '') => native().createFolder(name, parentPath),
  cancelUpload: (tempMessageId: string) => native().cancelUpload(tempMessageId),
  deleteMessage: (messageId: string) => native().deleteMessage(messageId),
  deleteMessages: (messageIds: string[]) =>
    Platform.OS === 'android' && NativeModules.PattuVaultTelegram?.deleteMessages
      ? native().deleteMessages!(messageIds)
      : Promise.all(messageIds.map((id) => native().deleteMessage(id))),
  downloadFile: (fileId: number) => native().downloadFile(fileId),
  pauseDownload: (fileId: number) => native().pauseDownload(fileId),
  getFileInfo: (fileId: number) => native().getFileInfo(fileId),
  getRemoteFile: (remoteFileId: string) => native().getRemoteFile(remoteFileId),
  updateMessageCaption: (messageId: string, captionText: string) => native().updateMessageCaption(messageId, captionText),
  renameMessage: (messageId: string, newName: string, folderPath = '') => native().renameMessage(messageId, newName, folderPath),

  onAuthUpdate: (cb: (e: TelegramAuthStatus) => void) => emitter?.addListener('pvTelegramAuth', cb) ?? { remove: () => {} },
  onFileUpdate: (cb: (e: TelegramFileEvent) => void) => emitter?.addListener('pvTelegramFile', cb) ?? { remove: () => {} },
  onSendSucceeded: (cb: (e: TelegramSendSucceededEvent) => void) => emitter?.addListener('pvTelegramSendSucceeded', cb) ?? { remove: () => {} },
  onSendFailed: (cb: (e: TelegramSendFailedEvent) => void) => emitter?.addListener('pvTelegramSendFailed', cb) ?? { remove: () => {} },
};
