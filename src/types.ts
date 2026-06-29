export type ImportanceLevel = 'low' | 'medium' | 'high';
export type TaskStatus = 'not started' | 'in progress' | 'done';
export type TaskCategory = 'study' | 'work' | 'personal' | 'bills' | 'interview' | 'other';

export interface SubTask {
  id: string;
  title: string;
  completed: boolean;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  dueDate: string; // ISO DateTime string or YYYY-MM-DDTHH:mm
  estimatedEffort: number; // in minutes
  importance: ImportanceLevel;
  status: TaskStatus;
  category: TaskCategory;
  subtasks: SubTask[];
  aiPriorityScore: number; // 0 to 100
  aiReasoning: string;
  scheduledTime: string | null; // e.g. "08:00", "09:00", or null
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

export interface TodayPlanItem {
  taskId: string;
  reason: string;
  order: number;
}

export interface DailyScheduleSlot {
  time: string; // "08:00", "09:00", ... "22:00"
  taskId: string | null;
}
