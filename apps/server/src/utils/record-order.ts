export function sortByNewest<T extends Record<string, any>>(list: T[], field = "updateTime"): T[] {
  return [...list].sort((left, right) => {
    const leftValue = new Date(left[field] || left.createTime || 0).getTime();
    const rightValue = new Date(right[field] || right.createTime || 0).getTime();
    return rightValue - leftValue;
  });
}
