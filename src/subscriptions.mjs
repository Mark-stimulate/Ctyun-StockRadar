export function subscribers(row) {
  if (row.subscribers) return JSON.parse(row.subscribers);
  return row.requester ? [{name:row.requester,userId:'',expiresAt:null}] : [];
}

export function activePeople(row, now=Date.now()) {
  return subscribers(row).filter(person=>!person.expiresAt || person.expiresAt>now);
}

export function parsePeople(input) {
  if (input.subscribers!==undefined && !Array.isArray(input.subscribers)) return null;
  const entries = input.subscribers ?? (input.requester === undefined ? [] : [{name:input.requester}]);
  if (!Array.isArray(entries) || entries.length>12) return null;
  const people = [];
  for (const person of entries) {
    if (typeof person?.name !== 'string') return null;
    const name = person.name.replace(/\s+/g,' ').trim();
    const userId = person.userId ?? '';
    const expiresAt = person.expiresAt ?? null;
    if (name.length>40 || typeof userId!=='string' || !/^[A-Za-z0-9_.-]{0,64}$/.test(userId)) return null;
    if (expiresAt!==null && (!Number.isSafeInteger(expiresAt) || expiresAt<1 || expiresAt>8640000000000000)) return null;
    if (!name && !userId && !expiresAt) continue;
    if (!name || people.some(p=>p.name===name || (userId && userId===p.userId))) return null;
    people.push({name,userId,expiresAt});
  }
  return people;
}

export function expired(row,now=Date.now()) {
  return subscribers(row).length>0 && activePeople(row,now).length===0;
}

export function summary(row,role,minutes,now) {
  const people = subscribers(row);
  const active = people.filter(person=>!person.expiresAt || person.expiresAt>now);
  const archived = Boolean(row.archivedAt) || (people.length>0 && !active.length);
  const enabled = Boolean(row.enabled) && !archived;
  const anchor = row.scheduleAnchor ?? row.checkedAt;
  const nextCheck = enabled && row.mode==='live' ? Math.max(now,anchor ? anchor+minutes*60000 : now) : null;
  return {
    enabled,archived,requester:active.map(p=>p.name).join('、'),
    subscribers:role==='admin' ? people : undefined, revision:row.revision,
    policy:row.policy,cooldown:row.cooldown,confirmed:row.confirmed,
    lastSuccess:row.lastSuccess,failures:row.failures,nextCheck,
  };
}
