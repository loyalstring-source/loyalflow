// WhatsApp messages to customers through the WhatsApp Business (Cloud) API.
// It sends only when the server has WHATSAPP_TOKEN and WHATSAPP_PHONE_ID in its .env; the keys are never kept in the database or shown on a page.
// A message that starts a conversation must use a template that Meta has approved, so each kind of message names its template.
// Without the keys nothing is sent: the caller gets 'not_set_up' and offers the message for one-tap sending instead.
export interface WaResult { ok: boolean; status: 'sent' | 'not_set_up' | 'failed'; detail: string }
export interface WaTemplate { name: string; language?: string; params: string[] }

export const waConfigured = (): boolean => !!(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_ID);
/** An Indian mobile number as WhatsApp wants it: digits only, with the country code. Empty when it does not look like a phone number. */
export function waNumber(phone: string): string { const d = (phone || '').replace(/\D/g, ''); return d.length === 10 ? `91${d}` : d.length === 11 && d.startsWith('0') ? `91${d.slice(1)}` : d.length >= 11 && d.length <= 15 ? d : ''; }
/** A link that opens WhatsApp with the message typed, for a person to send with one tap. */
export const waLink = (phone: string, text: string): string => `https://wa.me/${waNumber(phone)}?text=${encodeURIComponent(text)}`;

/** Tests swap this for a fake. */
export const waHook: { send: ((to: string, t: WaTemplate) => Promise<WaResult>) | null } = { send: null };

export async function sendWhatsApp(phone: string, t: WaTemplate): Promise<WaResult> {
  const to = waNumber(phone); if (!to) return { ok: false, status: 'failed', detail: 'No mobile number on the customer.' };
  if (waHook.send) return waHook.send(to, t);
  if (!waConfigured()) return { ok: false, status: 'not_set_up', detail: 'WhatsApp Business is not set up on the server yet.' };
  const version = process.env.WHATSAPP_API_VERSION || 'v21.0';
  try {
    const res = await fetch(`https://graph.facebook.com/${version}/${process.env.WHATSAPP_PHONE_ID}/messages`, { method: 'POST', headers: { authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: { name: t.name, language: { code: t.language || 'en' }, components: [{ type: 'body', parameters: t.params.map((text) => ({ type: 'text', text: text.slice(0, 900) })) }] } }) });
    if (res.ok) return { ok: true, status: 'sent', detail: 'Sent through WhatsApp Business.' };
    const err = await res.json().catch(() => ({})) as { error?: { message?: string } };
    return { ok: false, status: 'failed', detail: `WhatsApp refused it: ${err.error?.message || res.status}` };
  } catch (e) { return { ok: false, status: 'failed', detail: `Could not reach WhatsApp: ${(e as Error).message}` }; }
}
