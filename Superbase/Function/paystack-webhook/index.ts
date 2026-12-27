import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');
Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const raw = await req.text(); const signature = req.headers.get('x-paystack-signature') || ''; const secret = Deno.env.get('PAYSTACK_SECRET_KEY') || '';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
  if (!secret || expected !== signature) return new Response('Invalid signature', { status: 401 });
  try {
    const event = JSON.parse(raw); if (event.event !== 'charge.success') return new Response('ok');
    const d = event.data; const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: payment } = await admin.from('payments').select('id,order_id,amount').eq('reference', d.reference).eq('provider', 'paystack').maybeSingle();
    if (!payment || d.status !== 'success' || d.currency !== 'NGN' || Number(d.amount) !== Math.round(Number(payment.amount) * 100)) return new Response('ok');
    await admin.from('payments').update({ status: 'success', provider_response: d }).eq('id', payment.id);
    await admin.from('orders').update({ payment_status: 'paid' }).eq('id', payment.order_id);
    return new Response('ok');
  } catch { return new Response('Webhook processing failed', { status: 500 }); }
});
