import type { Workflow } from "../domain/workflow.js"
export class WorkflowValidator {

  private detectCycles(workflow: Workflow): void {
    const tasks = new Map(
      workflow.tasks.map(task => [task.id, task])
    );

    const visiting = new Set<string>();
    const visited = new Set<string>();

    const visit = (id: string): void => {
      if (visiting.has(id)) {
        throw new Error(
          `[VALIDATOR] Circular dependency detected: ${id}`
        );
      }

      if (visited.has(id)) {
        return;
      }

      visiting.add(id);
      const task = tasks.get(id)!; //Its ok to force unwrapp because we already checked for non existing ids in the validate function

      for (const dependency of task.dependencies) {
        visit(dependency);
      }

      visiting.delete(id);
      visited.add(id);
    }

    for (const task of workflow.tasks) {
      visit(task.id);
    }
  }


  validate(workflow: Workflow): void {
    if (workflow.tasks.length === 0) throw new Error("[VALIDATOR] Workflow must contain at least one task");
    const ids = new Set<string>();

    for (const task of workflow.tasks) {
      if (!task.id.trim()) throw new Error("[VALIDATOR] Task ID must not be empty");
      if (!task.objective.trim()) throw new Error(`[VALIDATOR] Task ${task.id} objective must not be empty`);
      if (!task.acceptanceCriteria.length) throw new Error(`[VALIDATOR] Task ${task.id} must have acceptance criteria`);
      const criteria = new Set<string>();
      const criterionIds = new Set<string>();
      for (const criterion of task.acceptanceCriteria) {
        if (!criterion.id.trim()) throw new Error(`[VALIDATOR] Task ${task.id} has empty criterion ID`);
        if (criterionIds.has(criterion.id)) throw new Error(`[VALIDATOR] Task ${task.id} has duplicate criterion ID: ${criterion.id}`);
        criterionIds.add(criterion.id);
        const normalized = criterion.description.trim();
        if (!normalized) throw new Error(`[VALIDATOR] Task ${task.id} has empty acceptance criterion`);
        if (criteria.has(normalized)) throw new Error(`[VALIDATOR] Task ${task.id} has duplicate acceptance criterion: ${normalized}`);
        criteria.add(normalized);
      }
      //Check for duplicate tasks ids
      if (ids.has(task.id)) {
        throw new Error(`[VALIDATOR] Duplicate task ID: ${task.id}`);
      }

      ids.add(task.id)



    }

    //Check for nonexisting dependencies 
    for (const task of workflow.tasks) {
      for (const dependency of task.dependencies) {
        if (dependency === task.id) throw new Error(`[VALIDATOR] Task ${task.id} depends on itself`);
        if (!ids.has(dependency)) {
          throw new Error(
            `[VALIDATOR] Task ${task.id} has unknown dependency: ${dependency}`
          );
        }
      }
    }

    this.detectCycles(workflow);
  }


}
