export interface ParsedRef {
  head: boolean;
  refName: string;
  shortName: string;
  upstream: string;
  ahead: number;
  behind: number;
  gone: boolean;
  hash: string;
  subject: string;
  kind: 'local' | 'remote' | 'tag';
}

export interface TrackInfo {
  ahead: number;
  behind: number;
  gone: boolean;
}

export interface DiffFile {
  status: string;
  path: string;
  oldPath?: string;
}

export const FOR_EACH_REF_FORMAT =
  '%(HEAD)%00%(refname)%00%(refname:short)%00%(upstream:short)%00%(upstream:track)%00%(objectname:short)%00%(subject)%00';

export function parseTrack(track: string): TrackInfo {
  const value = track.trim();
  if (!value) {
    return { ahead: 0, behind: 0, gone: false };
  }
  if (/\bgone\b/i.test(value)) {
    return { ahead: 0, behind: 0, gone: true };
  }

  const ahead = /ahead\s+(\d+)/i.exec(value);
  const behind = /behind\s+(\d+)/i.exec(value);
  return {
    ahead: ahead ? Number(ahead[1]) : 0,
    behind: behind ? Number(behind[1]) : 0,
    gone: false
  };
}

export function parseForEachRef(raw: string): ParsedRef[] {
  const result: ParsedRef[] = [];
  if (!raw) {
    return result;
  }

  const records = raw.split(/\0\r?\n/);
  for (const record of records) {
    const clean = record.replace(/\0+$/, '');
    if (!clean) {
      continue;
    }
    const fields = clean.split('\0');
    if (fields.length < 7) {
      continue;
    }

    const head = fields[0].replace(/^\r?\n/, '').trim() === '*';
    const refName = fields[1];
    const shortName = fields[2];
    const upstream = fields[3];
    const track = parseTrack(fields[4]);
    const hash = fields[5];
    const subject = fields[6];

    let kind: ParsedRef['kind'];
    if (refName.startsWith('refs/heads/')) {
      kind = 'local';
    } else if (refName.startsWith('refs/remotes/')) {
      kind = 'remote';
    } else if (refName.startsWith('refs/tags/')) {
      kind = 'tag';
    } else {
      continue;
    }

    if (kind === 'remote' && shortName.endsWith('/HEAD')) {
      continue;
    }

    result.push({
      head,
      refName,
      shortName,
      upstream,
      ahead: track.ahead,
      behind: track.behind,
      gone: track.gone,
      hash,
      subject,
      kind
    });
  }

  return result;
}

export function parseNameStatusZ(raw: string): DiffFile[] {
  const result: DiffFile[] = [];
  const tokens = raw.split('\0');
  let index = 0;

  while (index < tokens.length) {
    const status = tokens[index++];
    if (!status) {
      continue;
    }

    const code = status[0];
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[index++];
      const newPath = tokens[index++];
      if (oldPath && newPath) {
        result.push({ status: code, path: newPath, oldPath });
      }
      continue;
    }

    const filePath = tokens[index++];
    if (filePath) {
      result.push({ status: code, path: filePath });
    }
  }

  return result;
}
