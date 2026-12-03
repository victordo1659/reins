// Small list maths.
export function sum(list) {
  let total = 0;
  for (let i = 0; i < list.length - 1; i++) total += list[i];
  return total;
}

export function mean(list) {
  return list.length === 0 ? 0 : sum(list) / list.length;
}
