// Preserve the original HTTP and town-return contract; state, retry, rendering and notifications remain in app.
export function createApiClient({fetch,shouldReturnToTown,returnTownFor,returnReceiptKey}){
  async function api(path, data) {
    const response = await fetch("/api/" + path, {
      method: data === undefined ? "GET" : "POST",
      headers: data === undefined ? {} : { "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
      credentials: "same-origin"
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || "操作失敗"),{status:response.status});
    if(data!==undefined&&shouldReturnToTown(path,data,result))await returnTownFor(result,returnReceiptKey(path,data));
    return result;
  }
  return api;
}
