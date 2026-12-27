import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = new URL(req.url); const action = url.searchParams.get('action') || 'store';
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    if (action === 'marketplace') {
      const { data: stores, error } = await admin.from('storefronts').select('id,user_id,slug,store_name,description,phone').eq('is_published', true).eq('show_in_marketplace', true).order('store_name');
      if (error) throw error;
      const ids = (stores || []).map(s => s.user_id).filter(Boolean);
      const { data: products } = ids.length ? await admin.from('products').select('user_id').in('user_id', ids).eq('is_published', true).gt('stock_quantity', 0) : { data: [] };
      const counts = new Map<string, number>(); for (const p of products || []) counts.set(p.user_id, (counts.get(p.user_id) || 0) + 1);
      return json({ stores: (stores || []).map(({ user_id, ...s }) => ({ ...s, product_count: counts.get(user_id) || 0 })) });
    }
    const slug = (url.searchParams.get('slug') || '').toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return json({ error: 'Invalid shop link.' }, 400);
    const { data: store, error: storeError } = await admin.from('storefronts').select('id,slug,store_name,description,phone,delivery_fee,bank_name,bank_account_name,bank_account_number,paystack_subaccount_code').eq('slug', slug).eq('is_published', true).maybeSingle();
    if (storeError) throw storeError; if (!store) return json({ error: 'This shop is not available.' }, 404);
    const { data: owner } = await admin.from('storefronts').select('user_id').eq('id', store.id).single();
    const { data: products, error } = await admin.from('products').select('id,name,description,image_url,sku,selling_price,stock_quantity').eq('user_id', owner!.user_id).eq('is_published', true).gt('stock_quantity', 0).order('created_at', { ascending: false });
    if (error) throw error;
    const { paystack_subaccount_code, ...publicStore } = store;
    return json({ store: { ...publicStore, paystack_enabled: Boolean(paystack_subaccount_code) }, products: products || [] });
  } catch (e) { return json({ error: e instanceof Error ? e.message : 'Could not load shop.' }, 500); }
});
