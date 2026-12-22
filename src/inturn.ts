export const inTurn = <T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> =>
  items.reduce((before, item) => before.then((done) => run(item).then((result) => [...done, result])), Promise.resolve<R[]>([]));
