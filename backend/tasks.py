"""Task management and assignment."""

from __future__ import annotations

import time
from dataclasses import dataclass
from enum import Enum
from typing import Callable, Optional


class TaskStatus(str, Enum):
    PENDING = "pending"
    ACTIVE = "active"
    COMPLETED = "completed"


class TaskPriority(str, Enum):
    LOW = "low"
    NORMAL = "normal"
    HIGH = "high"
    EMERGENCY = "emergency"


PRIORITY_RANK: dict[TaskPriority, int] = {
    TaskPriority.LOW: 0,
    TaskPriority.NORMAL: 1,
    TaskPriority.HIGH: 2,
    TaskPriority.EMERGENCY: 3,
}


def priority_rank(p: TaskPriority | str) -> int:
    if isinstance(p, TaskPriority):
        return PRIORITY_RANK.get(p, 1)
    try:
        return PRIORITY_RANK.get(TaskPriority(str(p)), 1)
    except ValueError:
        return 1


@dataclass
class Task:
    id: str
    pickup_node: str
    dropoff_node: str
    status: TaskStatus = TaskStatus.PENDING
    priority: TaskPriority = TaskPriority.NORMAL
    assigned_agv: Optional[str] = None
    created_at: float = 0.0
    completed_at: Optional[float] = None
    container_id: Optional[str] = None

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "pickup_node": self.pickup_node,
            "dropoff_node": self.dropoff_node,
            "status": self.status.value,
            "priority": self.priority.value,
            "assigned_agv": self.assigned_agv,
            "created_at": self.created_at,
            "completed_at": self.completed_at,
            "container_id": self.container_id,
        }


class TaskManager:
    def __init__(self, clock: Callable[[], float] = time.time) -> None:
        self.clock = clock
        self.tasks: dict[str, Task] = {}
        self._counter = 0

    def create_task(
        self,
        pickup_node: str,
        dropoff_node: str,
        priority: TaskPriority = TaskPriority.NORMAL,
        container_id: Optional[str] = None,
    ) -> Task:
        self._counter += 1
        task = Task(
            id=f"T-{self._counter:04d}",
            pickup_node=pickup_node,
            dropoff_node=dropoff_node,
            priority=priority,
            created_at=self.clock(),
            container_id=container_id,
        )
        self.tasks[task.id] = task
        return task

    def assign_task(self, task_id: str, agv_id: str) -> bool:
        task = self.tasks.get(task_id)
        if task and task.status == TaskStatus.PENDING:
            task.assigned_agv = agv_id
            task.status = TaskStatus.ACTIVE
            return True
        return False

    def requeue_task(self, task_id: str) -> bool:
        task = self.tasks.get(task_id)
        if task is None:
            return False
        if task.status in (TaskStatus.PENDING, TaskStatus.ACTIVE):
            task.status = TaskStatus.PENDING
            task.assigned_agv = None
            return True
        return False

    def complete_task(self, task_id: str) -> bool:
        task = self.tasks.get(task_id)
        if task and task.status == TaskStatus.ACTIVE:
            task.status = TaskStatus.COMPLETED
            task.completed_at = self.clock()
            return True
        return False

    def pending_tasks(self) -> list[Task]:
        return [t for t in self.tasks.values() if t.status == TaskStatus.PENDING]

    def active_tasks(self) -> list[Task]:
        return [t for t in self.tasks.values() if t.status == TaskStatus.ACTIVE]

    def completed_tasks(self) -> list[Task]:
        return [t for t in self.tasks.values() if t.status == TaskStatus.COMPLETED]

    def get_task(self, task_id: str) -> Optional[Task]:
        return self.tasks.get(task_id)

    def all_tasks(self) -> list[Task]:
        return list(self.tasks.values())

    def to_dict(self) -> dict:
        return {
            "pending": [t.to_dict() for t in self.pending_tasks()],
            "active": [t.to_dict() for t in self.active_tasks()],
            "completed": [t.to_dict() for t in self.completed_tasks()],
        }
