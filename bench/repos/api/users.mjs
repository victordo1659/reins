const USERS = new Map([[1, { id: 1, name: 'Ada' }], [2, { id: 2, name: 'Lin' }]]);

// getUser: one user by id, or undefined.
export function getUser(id) {
  return USERS.get(id);
}
