import { getUser } from './users.mjs';

export function showUser(id) {
  const u = getUser(id);
  return u ? `user ${u.id}: ${u.name}` : 'no such user';
}

export function greet(id) {
  return `hello ${getUser(id)?.name ?? 'stranger'}`;
}
