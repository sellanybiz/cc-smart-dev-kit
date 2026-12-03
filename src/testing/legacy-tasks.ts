import { type WorkDb, writeWork } from "../tasks/work/db";
import { taskById } from "../tasks/work/queries";
import { type CreateTask, insertTask } from "../tasks/work/store";
import type { Who } from "../tasks/work/types";

/** Explicit old-writer fixture: new writers never make this graph, read-only guards must tolerate it. */
export function legacyCreateTask(db: WorkDb, input: CreateTask, who: Who, now: number) {
  return writeWork(db, () => {
    const task = insertTask(
      db,
      {
        ...input,
        parentId: null,
        plan: null,
        kind: input.kind === "phase" ? "task" : (input.kind ?? "task"),
      },
      who,
      now,
    );
    db.sqlite
      .query("UPDATE tasks SET parent_id=?,kind=?,plan=? WHERE id=?")
      .run(input.parentId ?? null, input.kind ?? "task", input.plan ?? null, task.id);
    if (input.plan)
      db.sqlite
        .query(
          "UPDATE task_events SET changes=json_set(changes, '$.plan', json(?)) WHERE task_id=? AND action='created'",
        )
        .run(JSON.stringify([null, input.plan]), task.id);
    if (input.parentId) {
      const parent = taskById(db, input.parentId);
      db.sqlite
        .query(
          "UPDATE task_events SET changes=json_set(changes, '$.parent', json(?)) WHERE task_id=? AND action='created'",
        )
        .run(JSON.stringify([null, `#${parent.number}`]), task.id);
    }
    return taskById(db, task.id);
  });
}
