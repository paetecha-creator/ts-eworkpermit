/**
 * Lightweight Firestore-compatible in-memory store for LOCAL_DEMO_MODE=true.
 * Lets developers preview & test all features locally before creating a Firebase project.
 * NEVER used on Vercel unless LOCAL_DEMO_MODE=true is explicitly set.
 */
function deepClone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

function createMemoryDb() {
  const store = new Map(); // path -> object

  function makeDocRef(colPath, docId) {
    const fullPath = `${colPath}/${docId}`;
    return {
      id: docId,
      path: fullPath,
      collection(subName) {
        return makeCollectionRef(`${fullPath}/${subName}`);
      },
      async get() {
        const exists = store.has(fullPath);
        return {
          id: docId,
          exists,
          ref: this,
          data: () => (exists ? deepClone(store.get(fullPath)) : undefined)
        };
      },
      async set(data, options = {}) {
        if (options && options.merge && store.has(fullPath)) {
          store.set(fullPath, Object.assign({}, store.get(fullPath), deepClone(data)));
        } else {
          store.set(fullPath, deepClone(data));
        }
      },
      async update(data) {
        const prev = store.get(fullPath) || {};
        store.set(fullPath, Object.assign({}, prev, deepClone(data)));
      },
      async delete() {
        store.delete(fullPath);
      }
    };
  }

  function makeCollectionRef(colPath, queryOpts = {}) {
    const prefix = `${colPath}/`;
    const listDocs = () => {
      const docs = [];
      for (const [k, v] of store.entries()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (rest.includes('/')) continue; // direct children only
        const ref = makeDocRef(colPath, rest);
        docs.push({
          id: rest,
          exists: true,
          ref,
          data: () => deepClone(v)
        });
      }
      if (queryOpts.orderByField) {
        const f = queryOpts.orderByField;
        const dir = queryOpts.orderByDir === 'desc' ? -1 : 1;
        docs.sort((a, b) => {
          const av = a.data()[f] ?? 0;
          const bv = b.data()[f] ?? 0;
          if (av < bv) return -1 * dir;
          if (av > bv) return 1 * dir;
          return 0;
        });
      }
      if (queryOpts.limitCount > 0) {
        return docs.slice(0, queryOpts.limitCount);
      }
      return docs;
    };

    return {
      doc(docId) {
        return makeDocRef(colPath, String(docId));
      },
      orderBy(field, dir = 'asc') {
        return makeCollectionRef(colPath, Object.assign({}, queryOpts, { orderByField: field, orderByDir: dir }));
      },
      limit(count) {
        return makeCollectionRef(colPath, Object.assign({}, queryOpts, { limitCount: count }));
      },
      async get() {
        const docs = listDocs();
        return { docs, empty: docs.length === 0, size: docs.length };
      }
    };
  }

  return {
    collection(name) {
      return makeCollectionRef(String(name));
    },
    batch() {
      const pending = [];
      return {
        set(ref, data, options) { pending.push(() => ref.set(data, options)); },
        update(ref, data) { pending.push(() => ref.update(data)); },
        delete(ref) { pending.push(() => ref.delete()); },
        async commit() {
          for (const fn of pending) await fn();
        }
      };
    }
  };
}

let _memDb = null;
function getMemoryDb() {
  if (!_memDb) _memDb = createMemoryDb();
  return _memDb;
}

module.exports = { getMemoryDb };
