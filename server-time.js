export const TICKETING_SITES = [
  {
    id: "nol",
    name: "NOL 티켓",
    url: "https://nol.yanolja.com/ticket",
    hostnames: ["nol.yanolja.com"]
  },
  {
    id: "yes24",
    name: "YES24 티켓",
    url: "https://ticket.yes24.com/",
    hostnames: ["ticket.yes24.com"]
  },
  {
    id: "ticketlink",
    name: "티켓링크",
    url: "https://www.ticketlink.co.kr/",
    hostnames: ["www.ticketlink.co.kr", "ticketlink.co.kr"]
  },
  {
    id: "melon",
    name: "멜론티켓",
    url: "https://ticket.melon.com/",
    hostnames: ["ticket.melon.com"]
  }
];

export const HTTP_URL_PATTERNS = ["http://*/*", "https://*/*"];

export function getSiteForUrl(url) {
  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return null;
  }

  return TICKETING_SITES.find((site) => site.hostnames.includes(parsedUrl.hostname)) || {
    id: `host:${parsedUrl.hostname}`,
    name: parsedUrl.hostname
  };
}

export function getPageIdentity(url) {
  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return null;
  }

  return `${parsedUrl.origin}${parsedUrl.pathname}${parsedUrl.search}`;
}

export function getHostPermissionPattern(url) {
  let parsedUrl;

  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return null;
  }

  return `${parsedUrl.protocol}//${parsedUrl.hostname}/*`;
}

