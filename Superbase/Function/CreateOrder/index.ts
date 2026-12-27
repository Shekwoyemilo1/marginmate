import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const clean = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  try {
    const body = await req.json();
    const slug = clean(body.slug, 48).toLowerCase(); const name = clean(body.customer_name, 120); const phone = clean(body.customer_phone, 30);
    const email = clean(body.customer_email, 254); const address = clean(body.delivery_address, 500); const notes = clean(body.customer_notes, 1000);
    const method = clean(body.payment_method, 30); const source = body.source === 'marketplace' ? 'marketplace' : 'shop_link';
    const requestId = clean(body.request_id, 36);
    const items = Array.isArray(body.items) ? body.items.slice(0, 30).map((x: any) => ({ product_id: clean(x.product_id, 50), quantity: Number(x.quantity) })) : [];
    if (!/^[0-9a-f-]{36}$/i.test(requestId) || !slug || name.length < 2 || phone.length < 7 || address.length < 5 || !items.length || items.some((x: any) => !/^[0-9a-f-]{36}$/i.test(x.product_id) || !Number.isInteger(x.quantity) || x.quantity < 1 || x.quantity > 99)) return json({ error: 'Please check your contact, delivery and cart details.' }, 400);
    if (!['paystack', 'bank_transfer', 'cash_on_delivery'].includes(method)) return json({ error: 'Choose a supported payment method.' }, 400);
    if (method === 'paystack' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'A valid email address is required for Paystack.' }, 400);
    const paystackSecret = Deno.env.get('PAYSTACK_SECRET_KEY'); const appUrl = Deno.env.get('PUBLIC_APP_URL');
    if (method === 'paystack' && (!paystackSecret || !appUrl)) return json({ error: 'Online payment is not configured yet. Please choose bank transfer or cash on delivery.' }, 503);
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!; const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const admin = createClient(supabaseUrl, serviceKey);
    const { data: shop, error: shopError } = await admin.from('storefronts').select('paystack_subaccount_code,is_published').eq('slug', slug).maybeSingle();
    if (shopError || !shop?.is_published) return json({ error: 'This shop is unavailable.' }, 404);
    if (method === 'paystack' && !shop.paystack_subaccount_code) return json({ error: 'This vendor has not enabled Paystack payments yet. Choose bank transfer or cash on delivery.' }, 400);
    let customerUserId: string | null = null;
    const authHeader = req.headers.get('Authorization');
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice(7); const authClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
      const { data } = await authClient.auth.getUser(token); customerUserId = data.user?.id || null;
    }
    const { data: order, error } = await admin.rpc('marginmate_create_store_order', {
      p_store_slug: slug, p_customer_name: name, p_customer_phone: phone, p_customer_email: email,
      p_delivery_address: address, p_customer_notes: notes, p_source: source, p_payment_method: method,
      p_customer_user_id: customerUserId, p_items: items, p_request_id: requestId
    });
    if (error) throw error;
    if (order.payment_method !== method) return json({ error: 'This checkout request was already submitted with a different payment method. Start a new checkout.' }, 409);
    if (method !== 'paystack' || order.payment_status === 'paid') return json({ ok: true, order, payment_method: method });
    const secret = paystackSecret!;
    const reference = `MM-${crypto.randomUUID().replaceAll('-', '').slice(0, 18).toUpperCase()}`;
    const callback = `${appUrl.replace(/\/$/, '')}/shop.html?slug=${encodeURIComponent(slug)}&reference=${encodeURIComponent(reference)}`;
    const payRes = await fetch('https://api.paystack.co/transaction/initialize', { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, amount: Math.round(Number(order.total_amount) * 100), currency: 'NGN', reference, callback_url: callback, subaccount: shop.paystack_subaccount_code, metadata: { order_id: order.order_id, order_number: order.order_number } }) });
    const payData = await payRes.json();
    if (!payRes.ok || !payData.status) { await admin.from('orders').update({ payment_status: 'failed' }).eq('id', order.order_id); throw new Error(payData.message || 'Paystack could not initialize payment.'); }
    const { data: blankPayment } = await admin.from('payments').select('id').eq('order_id', order.order_id).eq('provider', 'paystack').is('reference', null).maybeSingle();
    if (blankPayment) await admin.from('payments').update({ reference, provider_response: payData.data, status: 'pending' }).eq('id', blankPayment.id);
    else await admin.from('payments').insert({ order_id: order.order_id, provider: 'paystack', reference, amount: order.total_amount, status: 'pending', provider_response: payData.data });
    return json({ ok: true, order, authorization_url: payData.data.authorization_url, reference });
  } catch (e) { return json({ error: e instanceof Error ? e.message : 'Could not place order.' }, 400); }
});
