const STORAGE_KEY = 'taskState';

export async function saveTaskState(state) {
  // Set 不能直接序列化，转 Array
  const serializable = {
    ...state,
    visited: state.visited ? Array.from(state.visited) : [],
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: serializable });
}

export async function loadTaskState() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY];
  if (!data) return null;
  // Array 转 Set
  return {
    ...data,
    visited: new Set(data.visited || []),
  };
}

export async function clearTaskState() {
  await chrome.storage.local.remove(STORAGE_KEY);
}