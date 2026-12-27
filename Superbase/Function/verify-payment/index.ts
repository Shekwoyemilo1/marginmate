import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { reference } = await req.json(); if (!reference || typeof reference !== 'string') return json({ error: 'Payment reference is required.' }, 400);
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: payment, error } = await admin.from('payments').select('id,order_id,amount').eq('reference', reference).eq('provider', 'paystack').single();
    if (error || !payment) return json({ error: 'Payment reference not found.' }, 404);
    const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${Deno.env.get('PAYSTACK_SECRET_KEY')}` } });
    const result = await res.json(); const success = res.ok && result.status && result.data?.status === 'success' && Number(result.data.amount) === Math.round(Number(payment.amount) * 100) && result.data.currency === 'NGN';
    await admin.from('payments').update({ status: success ? 'success' : 'failed', provider_response: result.data || result }).eq('id', payment.id);
    if (success) await admin.from('orders').update({ payment_status: 'paid' }).eq('id', payment.order_id);
    else await admin.from('orders').update({ payment_status: 'failed' }).eq('id', payment.order_id);
    return json({ verified: success, status: success ? 'paid' : 'failed' });
  } catch (e) { return json({ error: e instanceof Error ? e.message : 'Could not verify payment.' }, 400); }
});
