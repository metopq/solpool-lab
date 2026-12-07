export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'solpool-lab-coingecko-proxy' });
    }
    if (!url.pathname.startsWith('/onchain/networks/solana/')) {
      return Response.json({ error: 'Forbidden path' }, { status: 403 });
    }
    const isPro = (env.COINGECKO_API_TIER || 'demo').toLowerCase() === 'pro';
    const upstreamBase = isPro ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
    const headerName = isPro ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
    const headers = new Headers({ Accept: 'application/json' });
    if (env.COINGECKO_API_KEY) headers.set(headerName, env.COINGECKO_API_KEY);
    const resp = await fetch(`${upstreamBase}${url.pathname}${url.search}`, { headers });
    const body = await resp.text();
    return new Response(body, {
      status: resp.status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=30',
        'Access-Control-Allow-Origin': '*'
      }
    });
  }
};
