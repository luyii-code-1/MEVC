import PostalMime from 'postal-mime';

/**
 * Shared MIME parser adapter powered by postal-mime (works identically in
 * Node.js 20+, Tencent Cloud SCF, and Cloudflare Workers).
 */
export async function parseMime(source) {
  const email = await PostalMime.parse(source);
  return {
    subject: email.subject || '',
    text: email.text || '',
    html: email.html || '',
    fromName: email.from ? email.from.name || '' : '',
    fromAddress: email.from ? email.from.address || '' : '',
    date: email.date ? new Date(email.date) : null
  };
}
