// The desktop app's update link, with no Electron in it so a test can load it.
export const APP_ID = 'ai.reins.desktop';
export const LATEST = 'https://api.github.com/repos/victordo1659/reins/releases/latest';
const PAGES = 'https://github.com/victordo1659/reins/releases/';
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)$/;

// The newest release as { version, url }, or undefined. The url is only ever a release page of this project.
export function latestOf(json) {
  const tag = json?.tag_name;
  const url = json?.html_url;
  if (typeof tag !== 'string' || typeof url !== 'string' || !SEMVER.test(tag) || !url.startsWith(PAGES)) return undefined;
  return { version: tag.replace(/^v/, ''), url };
}

// True when tag is a later x.y.z than current; anything else (a pre-release, junk) is false.
export function newer(current, tag) {
  const a = SEMVER.exec(current);
  const b = SEMVER.exec(tag);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) if (Number(a[i]) !== Number(b[i])) return Number(b[i]) > Number(a[i]);
  return false;
}
