const DEFAULT_RPC = import.meta.env?.VITE_SOLANA_RPC_URL || 'https://solana-rpc.publicnode.com';
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

export function detectBrowserWallet() {
  if (typeof window === 'undefined') return null;
  if (window.phantom?.solana?.isPhantom) return { name: 'Phantom', provider: window.phantom.solana };
  if (window.solflare?.isSolflare) return { name: 'Solflare', provider: window.solflare };
  if (window.solana) return { name: 'Solana Wallet', provider: window.solana };
  return null;
}

export async function connectBrowserWallet() {
  const detected = detectBrowserWallet();
  if (!detected) {
    throw new Error('No browser Solana wallet detected. Install Phantom/Solflare or paste any Solana address in Watch Mode.');
  }
  const resp = await detected.provider.connect();
  const pubkey = resp?.publicKey?.toString?.() || detected.provider.publicKey?.toString?.();
  if (!pubkey) throw new Error('Wallet connected without a public key.');
  return { walletName: detected.name, address: pubkey };
}

async function rpcCall(method, params, rpcUrl = DEFAULT_RPC) {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
  if (!res.ok) throw new Error(`Solana RPC HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || 'Solana RPC error');
  return data.result;
}

export async function fetchSolanaWalletBalances(address, rpcUrl = DEFAULT_RPC) {
  const [solRes, tokRes] = await Promise.all([
    rpcCall('getBalance', [address], rpcUrl),
    rpcCall(
      'getTokenAccountsByOwner',
      [address, { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }, { encoding: 'jsonParsed' }],
      rpcUrl
    ).catch(() => ({ value: [] }))
  ]);

  const solBalance = (solRes?.value || 0) / 1e9;
  const tokenMap = {};
  for (const item of tokRes?.value || []) {
    const info = item?.account?.data?.parsed?.info;
    const mint = info?.mint;
    const amt = Number(info?.tokenAmount?.uiAmount || 0);
    if (mint && amt > 0) {
      tokenMap[mint] = (tokenMap[mint] || 0) + amt;
    }
  }
  return { solBalance, tokenMap };
}

export async function verifyPoolOnChain(poolAddress, rpcUrl = DEFAULT_RPC) {
  const info = await rpcCall('getAccountInfo', [poolAddress, { encoding: 'base64' }], rpcUrl);
  const val = info?.value;
  if (!val) return { exists: false, owner: null, lamports: 0 };
  return {
    exists: true,
    owner: val.owner,
    lamports: val.lamports || 0,
    slot: info?.context?.slot || null
  };
}

export async function fetchJupiterRebalanceQuote({ inputMint = WSOL_MINT, outputMint, amountAtomic, slippageBps = 100 }) {
  const url = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${Math.max(100000, Math.floor(amountAtomic))}&slippageBps=${slippageBps}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Jupiter quote HTTP ${res.status}`);
  const data = await res.json();
  return {
    outAmountRaw: data.outAmount,
    priceImpactPct: Number(data.priceImpactPct || 0) * 100,
    routeLabel: (data.routePlan || [])
      .map((s) => s?.swapInfo?.label)
      .filter(Boolean)
      .join(' -> ') || 'Jupiter Best Route'
  };
}
