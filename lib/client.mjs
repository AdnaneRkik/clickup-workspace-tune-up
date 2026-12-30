// A small ClickUp client. It waits when ClickUp says "too many requests", repeats failed reads,
// and never repeats a write when it is not sure what happened.

export class ClickUpError extends Error {
  constructor(message, { status = null, code = null, unsure = false } = {}) {
    super(message);
    this.name = 'ClickUpError';
    this.status = status;
    this.code = code;
    /** True when a write was sent, but nobody knows if ClickUp carried it out. */
    this.unsure = unsure;
  }
}

const pause = ms => new Promise(done => setTimeout(done, ms));

export function createClient({
  token,
  base = 'https://api.clickup.com/api',
  fetch = globalThis.fetch,
  sleep = pause,
  now = Date.now,
  onWait = () => {},
  maxWaitMs = 65000,
  timeoutMs = 30000
}) {
  if (!token) throw new Error('A ClickUp token is needed.');
  const send = fetch;

  async function request(method, path, body) {
    const isRead = method === 'GET';
    let waits = 0;
    let retries = 0;
    for (;;) {
      let response;
      let text;
      try {
        response = await send(base + path, {
          method,
          headers: { Authorization: token, 'Content-Type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs)
        });
        text = await response.text();
      } catch (error) {
        if (isRead && retries < 3) { await sleep(1000 * 2 ** retries++); continue; }
        throw new ClickUpError(`${method} ${path}: no answer (${error.name})`, { unsure: !isRead });
      }

      // 429 means that ClickUp did nothing, so waiting and sending again is safe, also for a write.
      if (response.status === 429) {
        const reset = Number(response.headers.get('X-RateLimit-Reset')) * 1000;
        const wait = Math.max(1000, (reset > 0 ? reset - now() : 60000) + 500);
        if (waits++ >= 5 || wait > maxWaitMs) throw new ClickUpError(`${method} ${path}: too many requests`, { status: 429 });
        onWait(wait);
        await sleep(wait);
        continue;
      }
      if (response.status >= 500) {
        if (isRead && retries < 3) { await sleep(1000 * 2 ** retries++); continue; }
        throw new ClickUpError(`${method} ${path}: ClickUp has a problem (${response.status})`, { status: response.status, unsure: !isRead });
      }
      let data = {};
      try { data = text ? JSON.parse(text) : {}; } catch { /* an answer without JSON, for example 204 */ }
      if (!response.ok) {
        throw new ClickUpError(`${method} ${path}: ${data.err ?? data.message ?? 'refused'} (${response.status})`, { status: response.status, code: data.ECODE ?? null });
      }
      return data;
    }
  }

  const get = path => request('GET', path);
  const enc = encodeURIComponent;

  return {
    // Reading
    teams: async () => (await get('/v2/team')).teams,
    spaces: async teamId => (await get(`/v2/team/${enc(teamId)}/space?archived=false`)).spaces,
    folders: async spaceId => (await get(`/v2/space/${enc(spaceId)}/folder?archived=false`)).folders,
    folderlessLists: async spaceId => (await get(`/v2/space/${enc(spaceId)}/list?archived=false`)).lists,
    list: listId => get(`/v2/list/${enc(listId)}`),
    listFields: async listId => (await get(`/v2/list/${enc(listId)}/field`)).fields,
    spaceFields: async spaceId => (await get(`/v2/space/${enc(spaceId)}/field`)).fields,
    spaceTags: async spaceId => (await get(`/v2/space/${enc(spaceId)}/tag`)).tags,
    task: taskId => get(`/v2/task/${enc(taskId)}`),
    async tasks(listId) {
      const all = new Map();
      for (let page = 0; ; page++) {
        const { tasks, last_page } = await get(`/v2/list/${enc(listId)}/task?archived=false&include_closed=true&subtasks=true&page=${page}`);
        for (const task of tasks) all.set(task.id, task);
        if (tasks.length === 0 || last_page === true) return [...all.values()];
      }
    },
    async comments(taskId) {
      const all = new Map();
      let query = '';
      for (;;) {
        const { comments } = await get(`/v2/task/${enc(taskId)}/comment${query}`);
        const before = all.size;
        for (const c of comments) all.set(String(c.id), c);
        if (comments.length < 25 || all.size === before) return [...all.values()];
        const last = comments.at(-1);
        query = `?start=${enc(last.date)}&start_id=${enc(last.id)}`;
      }
    },

    // Writing
    updateTask: (taskId, change) => request('PUT', `/v2/task/${enc(taskId)}`, change),
    moveTask: (teamId, taskId, listId, options) => request('PUT', `/v3/workspaces/${enc(teamId)}/tasks/${enc(taskId)}/home_list/${enc(listId)}`, options),
    addTag: (taskId, tag) => request('POST', `/v2/task/${enc(taskId)}/tag/${enc(tag)}`),
    removeTag: (taskId, tag) => request('DELETE', `/v2/task/${enc(taskId)}/tag/${enc(tag)}`),
    createSpaceTag: (spaceId, name) => request('POST', `/v2/space/${enc(spaceId)}/tag`, { tag: { name, tag_fg: '#ffffff', tag_bg: '#5f55ee' } }),
    addComment: (taskId, text) => request('POST', `/v2/task/${enc(taskId)}/comment`, { comment_text: text, notify_all: false }),
    deleteComment: commentId => request('DELETE', `/v2/comment/${enc(commentId)}`),
    addLink: (taskId, otherId) => request('POST', `/v2/task/${enc(taskId)}/link/${enc(otherId)}`),
    deleteLink: (taskId, otherId) => request('DELETE', `/v2/task/${enc(taskId)}/link/${enc(otherId)}`),
    createFolder: (spaceId, name) => request('POST', `/v2/space/${enc(spaceId)}/folder`, { name }),
    createList: (folderId, name) => request('POST', `/v2/folder/${enc(folderId)}/list`, { name }),
    createFolderlessList: (spaceId, name) => request('POST', `/v2/space/${enc(spaceId)}/list`, { name }),
    createTask: (listId, task) => request('POST', `/v2/list/${enc(listId)}/task`, task),
    setField: (taskId, fieldId, value) => request('POST', `/v2/task/${enc(taskId)}/field/${enc(fieldId)}`, { value }),
    createWebhook: (teamId, endpoint, events) => request('POST', `/v2/team/${enc(teamId)}/webhook`, { endpoint, events })
  };
}
