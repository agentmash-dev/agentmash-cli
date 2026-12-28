// The person's GitHub picture for the share card, when this machine is signed
// in to agentmash (meta.user is their GitHub login). github.com/<login>.png
// is the public avatar, redirected to avatars.githubusercontent.com; the only
// thing sent is the login in that address. The picture goes into the story as
// a data URL, so the page needs no network and its PNG and video exports have
// it too. Anything off (no answer in 5 seconds, not an image, too big) leaves
// the card's placeholder.

const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_BYTES = 512 * 1024;

/** A data URL of the login's GitHub avatar, 136 px (twice the card's 68), or null. */
export async function githubAvatar(login, fetchImpl = fetch) {
  if (typeof login !== 'string' || !LOGIN.test(login)) return null;
  try {
    const res = await fetchImpl(`https://github.com/${login}.png?size=136`, { redirect: 'follow', headers: { 'User-Agent': 'agentmash-wrapped' }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const type = String(res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!TYPES.has(type)) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
    return `data:${type};base64,${bytes.toString('base64')}`;
  } catch {
    return null;
  }
}

/** Whether a value is a picture githubAvatar made, so the card draws nothing else. */
export function isAvatar(value) {
  return typeof value === 'string' && /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/.test(value) && value.length <= MAX_BYTES * 1.4;
}
