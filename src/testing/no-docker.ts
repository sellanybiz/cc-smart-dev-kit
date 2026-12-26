/**
 * A machine without Docker, for a test file whose cases run the worktrees command itself. The
 * real Docker of a test machine may answer late or not at all, and then the kit rightly keeps
 * every folder. A test of the question itself passes its own `call`.
 */
import { afterEach, beforeEach, spyOn } from "bun:test";
import * as machineFacts from "../worktrees/machine-facts";

export function withoutDocker(): void {
  const ask = machineFacts.dockerMounts;
  let docker: { mockRestore: () => void } | undefined;
  beforeEach(() => {
    docker = spyOn(machineFacts, "dockerMounts").mockImplementation((call) =>
      call === undefined ? [] : ask(call),
    );
  });
  afterEach(() => docker?.mockRestore());
}
