import { type FormEvent, useState } from "react";
import { db } from "./db";

type Task = {
  id: string;
  title: string;
  status: string;
  createdAt: string;
};

export function App() {
  const auth = db.useAuth();
  if (auth.status === "loading") return <main className="center">…</main>;
  if (auth.status === "signed-out") {
    return (
      <main className="center">
        <h1>Tasks</h1>
        <p className="muted">Your tasks, stored in your Superpaper.</p>
        <button type="button" className="primary" onClick={auth.signIn}>
          Sign in with Superpaper
        </button>
        {auth.error ? <p className="error">{auth.error.message}</p> : null}
      </main>
    );
  }
  return <Tasks onSignOut={auth.signOut} />;
}

function Tasks({ onSignOut }: { onSignOut: () => void }) {
  const status = db.useStatus();
  const { data, isLoading, error } = db.useQuery<{ tasks: Task[] }>({
    tasks: { $: { order: { createdAt: "desc" }, limit: 100 } },
  });
  const [title, setTitle] = useState("");
  const [problem, setProblem] = useState("");

  // Writes show at once; the promise only says whether Superpaper kept them.
  const run = (write: Promise<void>) =>
    write.catch((caught: Error) => setProblem(caught.message));

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    const now = new Date().toISOString();
    run(
      db.transact(
        db.tx.tasks[db.id()].update({
          title: title.trim(),
          status: "todo",
          createdAt: now,
          updatedAt: now,
        }),
      ),
    );
    setTitle("");
  };

  const toggle = (task: Task) => {
    const done = task.status !== "done";
    const now = new Date().toISOString();
    run(
      db.transact(
        db.tx.tasks[task.id].merge({
          status: done ? "done" : "todo",
          completedAt: done ? now : null,
          updatedAt: now,
        }),
      ),
    );
  };

  return (
    <main className="page">
      <header>
        <h1>Tasks</h1>
        <span className={`pill ${status}`}>{status}</span>
        <button type="button" className="link" onClick={onSignOut}>
          Sign out
        </button>
      </header>
      <form onSubmit={add}>
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Add a task"
          aria-label="New task"
        />
        <button type="submit" className="primary">
          Add
        </button>
      </form>
      {problem ? (
        <p className="error" role="alert">
          Undone: {problem}
        </p>
      ) : null}
      {error ? <p className="error">{error.message}</p> : null}
      {isLoading ? <p className="muted">Loading…</p> : null}
      <ul>
        {data?.tasks.map((task) => (
          <li key={task.id} className={task.status === "done" ? "done" : ""}>
            <label>
              <input
                type="checkbox"
                checked={task.status === "done"}
                onChange={() => toggle(task)}
              />
              <span>{task.title}</span>
            </label>
            <button
              type="button"
              className="link"
              aria-label={`Delete ${task.title}`}
              onClick={() => run(db.transact(db.tx.tasks[task.id].delete()))}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
      {data && data.tasks.length === 0 ? (
        <p className="muted">No tasks yet.</p>
      ) : null}
    </main>
  );
}
