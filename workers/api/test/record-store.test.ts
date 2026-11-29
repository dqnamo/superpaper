import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  type ContractStore,
  describeRecordStore,
  SCHEMA,
} from "@/lib/data/record-store.contract";
import type { TransactionOperation } from "@/lib/data/spec";
import { applyOperations, prepareOperations } from "@/lib/data/transaction";
import { sqliteRecordStore } from "../src/workspace/store";

type Row = { id: string; entity: string; data: string };
type LinkRow = {
  id: string;
  link: string;
  source_id: string;
  target_id: string;
};

/**
 * The shared RecordStore suite against a real Workspace object's SQLite.
 * `transact` runs exactly as Workspace.transact does (inside
 * storage.transaction), so the rollback assertions test SQLite, not a
 * snapshot copy. Reads are a mirror refreshed after every call.
 */
class SqliteContractStore implements ContractStore {
  private stub = env.WORKSPACE.getByName(crypto.randomUUID());
  private recordRows = new Map<string, Row>();
  private linkRows = new Map<string, LinkRow>();

  readonly records: ContractStore["records"];
  readonly links: ContractStore["links"];

  constructor() {
    const store = this;
    this.records = {
      has: (id) => store.recordRows.has(id),
      get size() {
        return store.recordRows.size;
      },
    };
    this.links = { has: (id) => store.linkRows.has(id) };
  }

  private async run<T>(
    work: (sql: SqlStorage, storage: DurableObjectStorage) => Promise<T> | T,
  ) {
    let failure: unknown;
    let value: T | undefined;
    await runInDurableObject(this.stub, async (_instance, state) => {
      try {
        value = await work(state.storage.sql, state.storage);
      } catch (error) {
        failure = error;
      }
      this.recordRows = new Map(
        state.storage.sql
          .exec<Row>("select id, entity, data from records")
          .toArray()
          .map((row) => [row.id, row]),
      );
      this.linkRows = new Map(
        state.storage.sql
          .exec<LinkRow>(
            "select id, link, source_id, target_id from record_links",
          )
          .toArray()
          .map((row) => [row.id, row]),
      );
    });
    if (failure) throw failure;
    return value as T;
  }

  transact(operations: TransactionOperation[]) {
    return this.run((sql, storage) =>
      storage.transaction(() =>
        applyOperations(
          SCHEMA,
          sqliteRecordStore(sql),
          prepareOperations(SCHEMA, operations).operations,
        ),
      ),
    );
  }

  data(id: string) {
    const row = this.recordRows.get(id);
    return row && (JSON.parse(row.data) as Record<string, unknown>);
  }

  linked(link: string) {
    return [...this.linkRows.values()]
      .filter((row) => row.link === link)
      .map((row) => [row.source_id, row.target_id]);
  }

  async breakLinks() {
    await this.run((sql) => {
      sql.exec("delete from record_links");
    });
  }
}

describeRecordStore(() => new SqliteContractStore());
