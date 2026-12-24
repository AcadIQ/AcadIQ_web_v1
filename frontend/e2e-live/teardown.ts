/** Lets the test backend drop its throwaway database before it is stopped. */
export default async function teardown() {
  await fetch("http://127.0.0.1:8090/__test/stop").catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}
