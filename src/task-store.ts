import fs from 'fs';
import path from 'path';
import { initializeApp } from 'firebase/app';
import { initializeFirestore, collection, getDocs, doc, setDoc, deleteDoc } from 'firebase/firestore';
import { Task } from './types';

// Read config from root directory
const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));

// Initialize Firebase
const firebaseApp = initializeApp(firebaseConfig);
export const db = initializeFirestore(firebaseApp, {}, firebaseConfig.firestoreDatabaseId || 'default');

// Initialize with some excellent real default tasks to give a polished initial experience
const DEFAULT_TASKS: Task[] = [
  {
    id: 'def-task-1',
    title: 'Work Project Presentation Prep',
    description: 'Assemble key slide decks, gather metrics, and practice flow of Q2 presentation.',
    dueDate: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 16), // due in 6 hours
    estimatedEffort: 120, // 2 hours
    importance: 'high',
    status: 'in progress',
    category: 'work',
    subtasks: [
      { id: 'sub-1', title: 'Prepare team Q2 metrics sheet', completed: true },
      { id: 'sub-2', title: 'Draft visual slides outline', completed: false },
      { id: 'sub-3', title: 'Rehearse delivery timing', completed: false }
    ],
    aiPriorityScore: 92,
    aiReasoning: 'Critical high-importance work task due very soon (6 hours left) with substantial effort (2 hours) remaining.',
    scheduledTime: '09:00',
    createdAt: new Date().toISOString()
  },
  {
    id: 'def-task-2',
    title: 'Review Midterm Chapter Notes',
    description: 'Complete synthesis of chapters 4 through 8, highlight key formulas.',
    dueDate: new Date(Date.now() + 28 * 60 * 60 * 1000).toISOString().slice(0, 16), // due tomorrow
    estimatedEffort: 90, // 1.5 hours
    importance: 'medium',
    status: 'not started',
    category: 'study',
    subtasks: [],
    aiPriorityScore: 68,
    aiReasoning: 'Study task due tomorrow. Best to chip away at this before it becomes high risk.',
    scheduledTime: '13:00',
    createdAt: new Date().toISOString()
  },
  {
    id: 'def-task-3',
    title: 'Pay monthly electricity bill',
    description: 'Login to portal, check credit amount, and process wire transfer.',
    dueDate: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString().slice(0, 16), // due in 2 days
    estimatedEffort: 15,
    importance: 'high',
    status: 'not started',
    category: 'bills',
    subtasks: [],
    aiPriorityScore: 72,
    aiReasoning: 'High importance financial bill. Short duration task that can be easily settled right away.',
    scheduledTime: '08:00',
    createdAt: new Date().toISOString()
  },
  {
    id: 'def-task-4',
    title: 'Practice coding interview challenges',
    description: 'Complete 2 algorithmic puzzles focusing on graph systems.',
    dueDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 16), // due in 5 days
    estimatedEffort: 60,
    importance: 'medium',
    status: 'done',
    category: 'interview',
    subtasks: [],
    aiPriorityScore: 25,
    aiReasoning: 'Completed onboarding interview prep task. Checked off proactively!',
    scheduledTime: null,
    createdAt: new Date().toISOString()
  }
];

export async function getTasks(uid: string = 'default-user'): Promise<Task[]> {
  try {
    const colRef = collection(db, 'users', uid, 'tasks');
    const snapshot = await getDocs(colRef);
    if (snapshot.empty) {
      // Seed with DEFAULT_TASKS so user gets a great onboarding experience
      const seededTasks: Task[] = [];
      for (const t of DEFAULT_TASKS) {
        const cloned = { ...t, createdAt: new Date().toISOString() };
        await setDoc(doc(db, 'users', uid, 'tasks', t.id), cloned);
        seededTasks.push(cloned);
      }
      return seededTasks;
    }
    const tasks: Task[] = [];
    snapshot.forEach((d) => {
      tasks.push(d.data() as Task);
    });
    // Sort tasks stably by createdAt
    tasks.sort((a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime());
    return tasks;
  } catch (err) {
    console.error(`Error reading tasks from Firestore for user ${uid}:`, err);
    return [];
  }
}

export async function saveTasks(uid: string = 'default-user', tasks: Task[]): Promise<void> {
  try {
    // Save tasks inside Firestore
    for (const task of tasks) {
      await setDoc(doc(db, 'users', uid, 'tasks', task.id), task);
    }
  } catch (err) {
    console.error(`Error saving tasks to Firestore for user ${uid}:`, err);
  }
}

export async function deleteTask(uid: string = 'default-user', taskId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'users', uid, 'tasks', taskId));
  } catch (err) {
    console.error(`Error deleting task ${taskId} from Firestore for user ${uid}:`, err);
  }
}
