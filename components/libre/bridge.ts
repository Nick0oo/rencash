import { requireOptionalNativeModule } from 'expo';

export type NoticeItem = {
  id: string;
  amount: number;
  at: number;
  app: string;
  direction: 'credit' | 'debit';
  account: string;
  source: 'bank' | 'bluetooth' | 'email';
  verified: boolean;
};

interface Listener {
  activate(accountId: string | null): Promise<void>;
  status(): Promise<{enabled: boolean; voice: boolean; packages: string[]; apps: {id:string; name:string}[]}>;
  openSettings(): Promise<void>;
  configure(packages: string[], voice: boolean): Promise<void>;
  testVoice(): Promise<void>;
  list(): Promise<NoticeItem[]>;
  importHistory(items: NoticeItem[]): Promise<void>;
  clear(): Promise<void>;
  receiveMail(item: NoticeItem & {owner: string; box: string; seq: number}): Promise<void>;
}

function engine() {
  const native = requireOptionalNativeModule<Listener>('RencashLibre');
  if (!native) throw Error('Instala la APK de Rencash Libre en Android para leer avisos bancarios.');
  return native;
}

export const libre: Listener = {
  activate: id => engine().activate(id),
  status: () => engine().status(),
  openSettings: () => engine().openSettings(),
  configure: (apps, voice) => engine().configure(apps, voice),
  testVoice: () => engine().testVoice(),
  list: () => engine().list(),
  importHistory: items => engine().importHistory(items),
  clear: () => engine().clear(),
  receiveMail: item => engine().receiveMail(item),
};
