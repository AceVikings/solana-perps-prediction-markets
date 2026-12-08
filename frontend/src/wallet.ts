import { useCallback, useEffect, useRef, useState } from 'react';
import { Keypair, Transaction } from '@solana/web3.js';
import { getWallets } from '@wallet-standard/app';

const chain = 'solana:devnet';
const practiceKey = 'countertape.devnet.practice';
const practiceActive = 'countertape.devnet.practice.active';
const registry = getWallets();

type Provider = ReturnType<typeof registry.get>[number];
type Account = Provider['accounts'][number];
type StandardFeatures = {
  'standard:connect'?: { connect(): Promise<{ accounts: readonly Account[] }> };
  'standard:disconnect'?: { disconnect(): Promise<void> };
  'standard:events'?: { on(name: 'change', listener: (event: { accounts?: readonly Account[] }) => void): () => void };
  'solana:signTransaction'?: { signTransaction(input: { account: Account; chain: string; transaction: Uint8Array }): Promise<readonly { signedTransaction: Uint8Array }[]> };
  'solana:signMessage'?: { signMessage(input: { account: Account; message: Uint8Array }): Promise<readonly { signature: Uint8Array }[]> };
};

export type Wallet = {
  name: string;
  address: string;
  signTransaction(input: Uint8Array): Promise<Uint8Array>;
  signMessage?: (input: Uint8Array) => Promise<Uint8Array>;
};

export const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
export const decode64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

function fromPractice(key: Keypair): Wallet {
  return {
    name: 'Practice',
    address: key.publicKey.toBase58(),
    async signTransaction(bytes) {
      const transaction = Transaction.from(bytes);
      transaction.partialSign(key);
      return transaction.serialize();
    },
    async signMessage(message) {
      const der = Uint8Array.from([48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32, ...key.secretKey.subarray(0, 32)]);
      const signer = await crypto.subtle.importKey('pkcs8', der, 'Ed25519', false, ['sign']);
      return new Uint8Array(await crypto.subtle.sign('Ed25519', signer, Uint8Array.from(message)));
    },
  };
}

function fromStandard(provider: Provider, accounts: readonly Account[]): Wallet | null {
  const features = provider.features as StandardFeatures;
  const account = accounts.find((entry) => entry.chains.includes(chain) && entry.features.includes('solana:signTransaction'));
  const transaction = features['solana:signTransaction'];
  const message = features['solana:signMessage'];
  if (!account || !transaction) return null;
  return {
    name: provider.name,
    address: account.address,
    async signTransaction(bytes) {
      const [output] = await transaction.signTransaction({ account, chain, transaction: bytes });
      if (!output) throw new Error('The wallet did not return a signed transaction.');
      return output.signedTransaction;
    },
    ...(message && {
      async signMessage(bytes: Uint8Array) {
        const [output] = await message.signMessage({ account, message: bytes });
        if (!output) throw new Error('The wallet did not sign the practice funding request.');
        return output.signature;
      },
    }),
  };
}

function restorePractice(): Wallet | null {
  if (!sessionStorage.getItem(practiceActive)) return null;
  const saved = sessionStorage.getItem(practiceKey);
  try {
    return saved ? fromPractice(Keypair.fromSecretKey(decode64(saved))) : null;
  } catch {
    sessionStorage.removeItem(practiceActive);
    sessionStorage.removeItem(practiceKey);
    return null;
  }
}

export function useWallet() {
  const [selected, setSelected] = useState<Wallet | null>(restorePractice);
  const [providers, setProviders] = useState(() => registry.get());
  const [hasPractice, setHasPractice] = useState(() => Boolean(sessionStorage.getItem(practiceKey)));
  const current = useRef(selected);
  const connection = useRef<{ unsubscribe?: () => void; provider: Provider } | null>(null);

  const update = useCallback((wallet: Wallet | null) => {
    current.current = wallet;
    setSelected(wallet);
  }, []);

  const unsubscribe = useCallback(() => {
    const previous = connection.current;
    connection.current = null;
    previous?.unsubscribe?.();
    return previous?.provider;
  }, []);

  useEffect(() => {
    const sync = () => setProviders(registry.get());
    const unregister = registry.on('unregister', (...removed) => {
      sync();
      if (connection.current && removed.includes(connection.current.provider)) {
        unsubscribe();
        update(null);
      }
    });
    const register = registry.on('register', sync);
    return () => { unregister(); register(); unsubscribe(); };
  }, [update, unsubscribe]);

  async function connect(provider: Provider) {
    const features = provider.features as StandardFeatures;
    const connected = await features['standard:connect']?.connect();
    const wallet = connected && fromStandard(provider, connected.accounts);
    if (!wallet) throw new Error('Enable Solana Devnet in this wallet and reconnect.');
    unsubscribe();
    connection.current = {
      provider,
      unsubscribe: features['standard:events']?.on('change', (event) => {
        if (event.accounts) update(fromStandard(provider, event.accounts));
      }),
    };
    sessionStorage.removeItem(practiceActive);
    update(wallet);
  }

  function practice() {
    const saved = sessionStorage.getItem(practiceKey);
    const key = saved ? Keypair.fromSecretKey(decode64(saved)) : Keypair.generate();
    sessionStorage.setItem(practiceKey, base64(key.secretKey));
    sessionStorage.setItem(practiceActive, '1');
    unsubscribe();
    update(fromPractice(key));
    setHasPractice(true);
  }

  async function disconnect() {
    const previous = unsubscribe();
    sessionStorage.removeItem(practiceActive);
    update(null);
    await (previous?.features as StandardFeatures | undefined)?.['standard:disconnect']?.disconnect();
  }

  return {
    wallet: selected, current,
    providers: providers.filter((provider) => provider.chains.includes(chain)
      && provider.features['standard:connect'] && provider.features['solana:signTransaction']),
    hasPractice, connect, practice, disconnect,
  };
}
