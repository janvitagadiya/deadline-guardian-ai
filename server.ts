import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import { getTasks, saveTasks, deleteTask } from './src/task-store';
import { Task, SubTask, ImportanceLevel, TaskStatus, TaskCategory } from './src/types';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
const PORT = 3000;

let _aiClient: GoogleGenAI | null = null;
function getAI(): GoogleGenAI {
  if (!_aiClient) {
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      throw new Error('GEMINI_API_KEY environment variable is required. Please add it in the Secrets panel in the AI Studio UI.');
    }
    _aiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return _aiClient;
}

app.use(express.json());

// Logger middleware
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// Helper: safe ID generation
function generateId() {
  return 'task-' + Math.random().toString(36).substring(2, 9);
}

// 1. Get all tasks
app.get('/api/tasks', async (req, res) => {
  try {
    const uid = (req.headers['x-user-uid'] as string) || 'default-user';
    const tasks = await getTasks(uid);
    res.json(tasks);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 2. Create a new task manually
app.post('/api/tasks', async (req, res) => {
  try {
    const uid = (req.headers['x-user-uid'] as string) || 'default-user';
    const { title, description, dueDate, estimatedEffort, importance, category } = req.body;
    if (!title || !dueDate) {
      return res.status(400).json({ error: 'Title and due date are required.' });
    }

    const tasks = await getTasks(uid);
    const newTask: Task = {
      id: generateId(),
      title,
      description: description || '',
      dueDate,
      estimatedEffort: Number(estimatedEffort) || 30,
      importance: (importance as ImportanceLevel) || 'medium',
      status: 'not started',
      category: (category as TaskCategory) || 'other',
      subtasks: [],
      aiPriorityScore: 50, // default, will be updated during global priority recomputation
      aiReasoning: 'Newly created task. Awaiting prioritize calculations.',
      scheduledTime: null,
      createdAt: new Date().toISOString()
    };

    tasks.push(newTask);
    await saveTasks(uid, tasks);
    res.status(201).json(newTask);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 3. Update an existing task
app.put('/api/tasks/:id', async (req, res) => {
  try {
    const uid = (req.headers['x-user-uid'] as string) || 'default-user';
    const { id } = req.params;
    const updates = req.body;
    const tasks = await getTasks(uid);
    const index = tasks.findIndex(t => t.id === id);

    if (index === -1) {
      return res.status(404).json({ error: 'Task not found' });
    }

    tasks[index] = { ...tasks[index], ...updates };
    await saveTasks(uid, tasks);
    res.json(tasks[index]);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 4. Delete a task
app.delete('/api/tasks/:id', async (req, res) => {
  try {
    const uid = (req.headers['x-user-uid'] as string) || 'default-user';
    const { id } = req.params;
    await deleteTask(uid, id);
    res.json({ id });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// 5. NLP Quick Add (Function calling / JSON output parsing)
app.post('/api/tasks/quick-add', async (req, res) => {
  try {
    const { text, refDate } = req.body;
    if (!text) {
      return res.status(400).json({ error: 'Text prompt description is required.' });
    }

    const referenceDateString = refDate || new Date().toISOString();
    let parsedJson: any = null;

    try {
      const response = await getAI().models.generateContent({
        model: 'gemini-3.5-flash',
        contents: `Parse the following natural language task description into a structured task object.
The current local reference date/time is: "${referenceDateString}".
Relative references (e.g. "by tomorrow noon", "Friday 5pm", "in two hours", "next Monday") must be parsed relative to this reference time.

Task description: "${text}"`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: ['title', 'dueDate', 'estimatedEffort', 'importance', 'category'],
            properties: {
              title: {
                type: Type.STRING,
                description: 'Clear summary of the task.'
              },
              description: {
                type: Type.STRING,
                description: 'Any extra details, requirements, or steps described.'
              },
              dueDate: {
                type: Type.STRING,
                description: 'Due date in YYYY-MM-DDTHH:mm format, resolved carefully relative to the reference time.'
              },
              estimatedEffort: {
                type: Type.INTEGER,
                description: 'Estimated commitment time in minutes. E.g. "3 hours" -> 180, "45 mins" -> 45. Default to 60 if none stated.'
              },
              importance: {
                type: Type.STRING,
                description: 'Importance rating based on tone or words like urgent, vital, optionally, standard.',
                enum: ['low', 'medium', 'high']
              },
              category: {
                type: Type.STRING,
                description: 'The type category representation.',
                enum: ['study', 'work', 'personal', 'bills', 'interview', 'other']
              }
            }
          }
        }
      });

      parsedJson = JSON.parse(response.text?.trim() || '{}');
    } catch (geminiError: any) {
      console.warn('Gemini NLP busy, using local robust backup parser.');
      
      // Smart Heuristics local parser fallback
      const lowerText = text.toLowerCase();
      let estMinutes = 60;
      
      // Parse effort
      const hourMatch = lowerText.match(/(\d+)\s*(hour|hr)/);
      const minMatch = lowerText.match(/(\d+)\s*(min|minute)/);
      if (hourMatch) {
        estMinutes = Number(hourMatch[1]) * 60;
      } else if (minMatch) {
         estMinutes = Number(minMatch[1]);
      }

      // Parse Category
      let cat: TaskCategory = 'other';
      if (/study|exam|reading|course| homework|assignment/i.test(lowerText)) cat = 'study';
      else if (/work|report|presentation|presentation|meeting|doc|proposal/i.test(lowerText)) cat = 'work';
      else if (/bill|pay|electric|water|subscription|credit/i.test(lowerText)) cat = 'bills';
      else if (/interview|hiring|portfolio|apply/i.test(lowerText)) cat = 'interview';
      else if (/personal|buy|gym|workout|call/i.test(lowerText)) cat = 'personal';

      // Parse Importance
      let imp: ImportanceLevel = 'medium';
      if (/urgent|critical|vital|immediate|high|asap/i.test(lowerText)) imp = 'high';
      else if (/low|optional|secondary/i.test(lowerText)) imp = 'low';

      // Parse Due Date
      const referenceMs = Date.parse(referenceDateString) || Date.now();
      let dueOffsetMs = 24 * 60 * 60 * 1000; // default tomorrow (24h)
      if (/today/i.test(lowerText)) {
        dueOffsetMs = 4 * 60 * 60 * 1000; // 4 hours from now
      } else if (/tomorrow/i.test(lowerText)) {
        dueOffsetMs = 24 * 60 * 60 * 1000;
      } else if (/next week/i.test(lowerText)) {
        dueOffsetMs = 7 * 24 * 60 * 60 * 1000;
      }
      const targetDueDate = new Date(referenceMs + dueOffsetMs).toISOString().slice(0, 16);

      parsedJson = {
        title: text.split(/[.,;\n]/)[0].trim().substring(0, 80),
        description: `Auto-parsed locally from: "${text}"`,
        dueDate: targetDueDate,
        estimatedEffort: estMinutes,
        importance: imp,
        category: cat
      };
    }
    
    // Build a complete Task with parsed credentials
    const uid = (req.headers['x-user-uid'] as string) || 'default-user';
    const tasks = await getTasks(uid);
    const newTask: Task = {
      id: generateId(),
      title: parsedJson.title || 'Parsed Task',
      description: parsedJson.description || '',
      dueDate: parsedJson.dueDate || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16),
      estimatedEffort: parsedJson.estimatedEffort || 60,
      importance: parsedJson.importance || 'medium',
      status: 'not started',
      category: parsedJson.category || 'other',
      subtasks: [],
      aiPriorityScore: 50,
      aiReasoning: 'Parsed and scheduled smoothly by our offline backup algorithm.',
      scheduledTime: null,
      createdAt: new Date().toISOString()
    };

    tasks.push(newTask);
    await saveTasks(uid, tasks);

    res.json({ success: true, task: newTask });
  } catch (error: any) {
    console.error('NLP parsing error:', error);
    res.status(500).json({ error: error.message });
  }
});

// 6. Split task breakdown into subtasks
app.post('/api/tasks/:id/breakdown', async (req, res) => {
  try {
    const uid = (req.headers['x-user-uid'] as string) || 'default-user';
    const { id } = req.params;
    const tasks = await getTasks(uid);
    const index = tasks.findIndex(t => t.id === id);

    if (index === -1) {
      return res.status(404).json({ error: 'Task not found' });
    }

    const task = tasks[index];
    let substepsList: string[] = [];

    try {
      const response = await getAI().models.generateContent({
        model: 'gemini-3.5-flash',
        contents: `For the following task, break it down into 3 to 5 clear, concrete, actionable, sequential sub-steps for a checklist.
Task Title: "${task.title}"
Task Description: "${task.description}"
Category: "${task.category}"`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: ['substeps'],
            properties: {
              substeps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'List of 3 to 5 actionable subtasks'
              }
            }
          }
        }
      });

      const result = JSON.parse(response.text?.trim() || '{}');
      substepsList = result.substeps || [];
    } catch (geminiError) {
      console.warn('Gemini breakdown busy, falling back to clean category-based sequential steps for', task.title);

      if (task.category === 'study') {
        substepsList = [
          'Gather requisite chapters, references, notes, and past exams questions',
          'Complete dedicated block of concentrated reading notes review',
          'Summarize critical key concepts/formulas on standard study sheet',
          'Practice representative challenge queries for confidence checks'
        ];
      } else if (task.category === 'work') {
        substepsList = [
          'Define the exact scope specifications, milestones, and output formats',
          'Assemble foundational data metrics, draft core structure',
          'Synthesize main artifacts/presentations with high precision',
          'Perform rigorous review loop before submitting final works'
        ];
      } else if (task.category === 'bills') {
        substepsList = [
          'Retrieve complete statement and check details relative to due dates',
          'Access verified secure payment provider portal',
          'Process electronic wire transfer/disbursement smoothly',
          'Record trace receipt logs in local financial ledger'
        ];
      } else if (task.category === 'interview') {
        substepsList = [
          'Research key company mission markers, products, and tech stack',
          'Formulate concise answers for behavioral scenarios (STAR method)',
          'Solve representative trial algorithmic/system-design exercises',
          'Confirm calendar link connectivity, audio/mic setup, and attire'
        ];
      } else {
        substepsList = [
          'Determine the core action priorities & clear standard constraints',
          'Setup dedicated distraction-free time block focused entirely on execution',
          'Complete draft of the most high-effort step requirements',
          'Conduct final validation passes before marking milestone completed'
        ];
      }
    }

    const generatedSubtasks: SubTask[] = substepsList.map((title, i) => ({
      id: `${task.id}-sub-${i}-${Date.now()}`,
      title,
      completed: false
    }));

    task.subtasks = generatedSubtasks;
    tasks[index] = task;
    await saveTasks(uid, tasks);

    res.json({ success: true, subtasks: generatedSubtasks });
  } catch (error: any) {
    console.error('Breakdown generation error:', error);
    res.status(500).json({ error: error.message });
  }
});

// 7. Global Intelligent Priority & Hazard Score calculations
app.post('/api/tasks/recompute-priorities', async (req, res) => {
  try {
    const uid = (req.headers['x-user-uid'] as string) || 'default-user';
    const tasks = await getTasks(uid);
    const activeTasks = tasks.filter(t => t.status !== 'done');

    if (activeTasks.length === 0) {
      return res.json(tasks); // nothing to recompute
    }

    const referenceTime = new Date().toISOString();
    let scoreMap = new Map<string, { score: number, reason: string }>();

    try {
      const response = await getAI().models.generateContent({
        model: 'gemini-3.5-flash',
        contents: `You are Deadline Guardian scheduler. Calculate a smart priority score (0-100) and actionable proactive reasoning for each of these active tasks.
Current Reference Time is: "${referenceTime}".

Consider:
- Time remaining until due date vs estimated effort. If a task takes 2 hours of work and is due in 3 hours, its score must be extremely high (e.g., 90-100) and flagged as "At Risk".
- Importance Level (high contributes more, low contributes less).
- Overdue tasks must receive highly elevated scores.

Here is the JSON list of tasks:
${JSON.stringify(activeTasks.map(t => ({
  id: t.id,
  title: t.title,
  dueDate: t.dueDate,
  estimatedEffort: t.estimatedEffort,
  importance: t.importance,
  category: t.category
})), null, 2)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: ['priorities'],
            properties: {
              priorities: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  required: ['taskId', 'score', 'proactiveReasoning'],
                  properties: {
                    taskId: { type: Type.STRING },
                    score: { type: Type.INTEGER, description: 'Score from 0 to 100.' },
                    proactiveReasoning: { type: Type.STRING, description: 'One-sentence proactive warning or supportive tip.' }
                  }
                }
              }
            }
          }
        }
      });

      const responseObj = JSON.parse(response.text?.trim() || '{}');
      if (responseObj.priorities && Array.isArray(responseObj.priorities)) {
        for (const p of responseObj.priorities) {
          scoreMap.set(p.taskId, { score: p.score, reason: p.proactiveReasoning });
        }
      }
    } catch (geminiError) {
      console.warn('Gemini priority score calculation busy, calculating via sturdy local math-heuristics.');

      for (const t of activeTasks) {
        let score = 40; // baseline
        
        // Importance factor
        if (t.importance === 'high') score += 30;
        else if (t.importance === 'medium') score += 15;

        // Timeline buffer factor
        const dueTime = Date.parse(t.dueDate);
        const hoursLeft = (dueTime - Date.now()) / (1000 * 60 * 60);

        if (hoursLeft <= 0) {
          score = 98; // overdue is critical
        } else {
          const effortHours = t.estimatedEffort / 60;
          // Ratio of effort relative to remaining time
          const tightRatio = effortHours / hoursLeft;
          if (tightRatio >= 1.0) {
            score += 30; // Severe deficit
          } else if (hoursLeft <= 12) {
            score += 20; // 12hr warning
          } else if (hoursLeft <= 24) {
            score += 10; // next 24h
          }
        }

        const clampedScore = Math.min(100, Math.max(10, score));
        let localReason = `Proactive guard check: ${t.estimatedEffort} min estimate relative to ${hoursLeft < 0 ? 'Overdue' : `${hoursLeft.toFixed(1)} hrs left`} timelines.`;
        if (clampedScore > 85) {
          localReason = `🚨 Ultra high threat! Extremely narrow completion buffer. Start executing this block immediately!`;
        } else if (clampedScore > 65) {
          localReason = `⚠️ High task risk. We recommend beginning preparatory steps during your next focused slot.`;
        }

        scoreMap.set(t.id, { score: clampedScore, reason: localReason });
      }
    }

    // Update the local tasks list
    const updatedTasks = tasks.map(t => {
      if (t.status === 'done') {
        return {
          ...t,
          aiPriorityScore: 10,
          aiReasoning: 'Task completed successfully!'
        };
      }
      const scoreObj = scoreMap.get(t.id);
      if (scoreObj) {
        return {
          ...t,
          aiPriorityScore: scoreObj.score,
          aiReasoning: scoreObj.reason
        };
      }
      return t;
    });

    await saveTasks(uid, updatedTasks);
    res.json(updatedTasks);
  } catch (error: any) {
    console.error('Recompute priorities error:', error);
    res.status(500).json({ error: error.message });
  }
});

// 8. Generate Daily Schedule layout (Time allocation matching 8am–10pm)
app.post('/api/tasks/generate-schedule', async (req, res) => {
  try {
    const uid = (req.headers['x-user-uid'] as string) || 'default-user';
    const tasks = await getTasks(uid);
    const activeTasks = tasks.filter(t => t.status !== 'done');

    const availableSlots = [
      '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', 
      '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'
    ];

    if (activeTasks.length === 0) {
      // Clear scheduling slots if no active tasks
      const cleanedTasks = tasks.map(t => ({ ...t, scheduledTime: null }));
      await saveTasks(uid, cleanedTasks);
      return res.json(cleanedTasks);
    }

    const referenceTime = new Date().toISOString();
    const allocationsMap = new Map<string, string | null>();

    try {
      const response = await getAI().models.generateContent({
        model: 'gemini-3.5-flash',
        contents: `We need to generate a beautiful time-blocked layout for today.
Allocate the most urgent/highly prioritized active tasks into specific hourly slots between 08:00 and 22:00.
Consider estimatedEffort (in minutes) and task dueDates.
Leave realistic gaps if possible, or back-to-back if extremely tight.
Each slot should have AT MOST one taskId, or null if free. A single task can span multiple consecutive slots if estimatedEffort > 60 mins.

Reference Time: "${referenceTime}"

List of active tasks to schedule:
${JSON.stringify(activeTasks.map(t => ({
  id: t.id,
  title: t.title,
  estimatedEffort: t.estimatedEffort,
  importance: t.importance,
  dueDate: t.dueDate,
  aiPriorityScore: t.aiPriorityScore
})), null, 2)}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: ['allocations'],
            properties: {
              allocations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  required: ['timeSlot', 'taskId'],
                  properties: {
                    timeSlot: { type: Type.STRING, description: 'Matching hourly block like "09:00"' },
                    taskId: { type: Type.STRING, description: 'Task ID or null if unallocated' }
                  }
                }
              }
            }
          }
        }
      });

      const parsed = JSON.parse(response.text?.trim() || '{}');
      if (parsed.allocations && Array.isArray(parsed.allocations)) {
        for (const item of parsed.allocations) {
          if (item.taskId && item.taskId !== 'null') {
            allocationsMap.set(item.taskId, item.timeSlot); // assign the slot
          }
        }
      }
    } catch (geminiError) {
      console.warn('Gemini scheduler busy, assigning available tasks sequentially to standard slots.');
      
      // Sort active items by Priority Score
      const sortedActive = [...activeTasks].sort((a,b) => b.aiPriorityScore - a.aiPriorityScore);
      let slotIndex = 1; // start at 09:00, or 08:00
      
      for (const t of sortedActive) {
        if (slotIndex < availableSlots.length) {
          allocationsMap.set(t.id, availableSlots[slotIndex]);
          slotIndex += 2; // allocate slots with a 1-hour gap buffer!
        }
      }
    }

    // Update scheduledTime fields in task storage
    const updatedTasks = tasks.map(t => {
      const allocatedSlot = allocationsMap.get(t.id);
      return {
        ...t,
        scheduledTime: allocatedSlot || null
      };
    });

    await saveTasks(uid, updatedTasks);
    res.json(updatedTasks);
  } catch (error: any) {
    console.error('Schedule generation error:', error);
    res.status(500).json({ error: error.message });
  }
});

// 9. AI Copilot Chat Assistant (with interactive tools using gemini function-calling)
app.post('/api/assistant/chat', async (req, res) => {
  try {
    const { message, chatHistory } = req.body;
    if (!message) {
      return res.status(400).json({ error: 'Message body is required.' });
    }

    const uid = (req.headers['x-user-uid'] as string) || 'default-user';
    // Get current tasks list for context
    let tasks = await getTasks(uid);
    let finalAnswer = '';
    let dbUpdated = false;

    try {
      // Define task mutation tool functions
      const toolsConfig = {
        functionDeclarations: [
          {
            name: 'markTaskDone',
            description: 'Mark a task completed/finished by its taskId',
            parameters: {
              type: Type.OBJECT,
              required: ['taskId'],
              properties: {
                taskId: { type: Type.STRING, description: 'The unique ID of the task to complete.' }
              }
            }
          },
          {
            name: 'rescheduleTask',
            description: 'Reschedule a task to a different due date and time',
            parameters: {
              type: Type.OBJECT,
              required: ['taskId', 'newDueDate'],
              properties: {
                taskId: { type: Type.STRING, description: 'The unique ID of the task.' },
                newDueDate: { type: Type.STRING, description: 'The replacement due date in YYYY-MM-DDTHH:mm input standard' }
              }
            }
          },
          {
            name: 'adjustEffortEstimate',
            description: 'Adjust or correct the estimated completion effort of a task',
            parameters: {
              type: Type.OBJECT,
              required: ['taskId', 'newEffortInMinutes'],
              properties: {
                taskId: { type: Type.STRING, description: 'The unique ID of the task.' },
                newEffortInMinutes: { type: Type.INTEGER, description: 'The corrected minutes estimate' }
              }
            }
          },
          {
            name: 'createTask',
            description: 'Create a new task with key properties',
            parameters: {
              type: Type.OBJECT,
              required: ['title', 'dueDate', 'estimatedEffort', 'importance', 'category'],
              properties: {
                title: { type: Type.STRING, description: 'Title of the task' },
                dueDate: { type: Type.STRING, description: 'Due date string in Format YYYY-MM-DDTHH:mm' },
                estimatedEffort: { type: Type.INTEGER, description: 'Effort parameter in minutes' },
                importance: { type: Type.STRING, enum: ['low', 'medium', 'high'] },
                category: { type: Type.STRING, enum: ['study', 'work', 'personal', 'bills', 'interview', 'other'] },
                description: { type: Type.STRING }
              }
            }
          }
        ]
      };

      // Prepare system instructions with current reference data context
      const currentRefTime = new Date().toISOString();
      const systemInstruction = `You are Deadline Guardian Copilot, a calm, proactive, supportive productivity companion that actively helps users finish tasks before deadlines.
Avoid sounding dry. Be empathetic, encouraging, and highly specific. Refer directly to tasks on their list, their deadlines, and remaining efforts.

Current reference time: "${currentRefTime}"

Active Tasks in the system:
${JSON.stringify(tasks.filter(t => t.status !== 'done').map(t => ({ id: t.id, title: t.title, dueDate: t.dueDate, estimatedEffort: t.estimatedEffort, importance: t.importance })), null, 2)}

You can execute actions on behalf of the user using the provided function calling tools. When the user requests to mark something done, reschedule it, adjust efforts, or create tasks, execute the corresponding tool immediately! After executing, politely confirm the action in your response description naturally.`;

      const contents = [
        ...(chatHistory || []).map((msg: any) => ({
          role: msg.sender === 'user' ? 'user' : 'model',
          parts: [{ text: msg.text }]
        })),
        { role: 'user', parts: [{ text: message }] }
      ];

      // Call Gemini with tools
      let response = await getAI().models.generateContent({
        model: 'gemini-3.5-flash',
        contents,
        config: {
          systemInstruction,
          tools: [toolsConfig]
        }
      });

      let functionCalls = response.functionCalls;
      finalAnswer = response.text || '';

      // Handle tool interactions
      if (functionCalls && functionCalls.length > 0) {
        console.log('Gemini requested function calls:', functionCalls);
        const actionSummaries: string[] = [];

        for (const call of functionCalls) {
          const { name, args } = call;
          tasks = await getTasks(uid); // reload latest copy

          if (name === 'markTaskDone') {
            const { taskId } = args as { taskId: string };
            const index = tasks.findIndex(t => t.id === taskId);
            if (index !== -1) {
              tasks[index].status = 'done';
              tasks[index].aiPriorityScore = 10;
              tasks[index].aiReasoning = 'Task marked completed!';
              actionSummaries.push(`Successfully marked "${tasks[index].title}" as completed!`);
              dbUpdated = true;
            } else {
              actionSummaries.push(`Could not locate task with ID "${taskId}".`);
            }
          } else if (name === 'rescheduleTask') {
            const { taskId, newDueDate } = args as { taskId: string; newDueDate: string };
            const index = tasks.findIndex(t => t.id === taskId);
            if (index !== -1) {
              tasks[index].dueDate = newDueDate;
              actionSummaries.push(`Successfully rescheduled "${tasks[index].title}" to ${newDueDate}!`);
              dbUpdated = true;
            } else {
              actionSummaries.push(`Could not locate task with ID "${taskId}" to reschedule.`);
            }
          } else if (name === 'adjustEffortEstimate') {
            const { taskId, newEffortInMinutes } = args as { taskId: string; newEffortInMinutes: number };
            const index = tasks.findIndex(t => t.id === taskId);
            if (index !== -1) {
              tasks[index].estimatedEffort = newEffortInMinutes;
              actionSummaries.push(`Successfully updated estimated effort of "${tasks[index].title}" to ${newEffortInMinutes} minutes.`);
              dbUpdated = true;
            } else {
              actionSummaries.push(`Could not check task with ID "${taskId}".`);
            }
          } else if (name === 'createTask') {
            const payload = args as { title: string; dueDate: string; estimatedEffort: number; importance: ImportanceLevel; category: TaskCategory; description?: string };
            const newTask: Task = {
              id: generateId(),
              title: payload.title || 'New Task',
              dueDate: payload.dueDate || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16),
              estimatedEffort: Number(payload.estimatedEffort) || 60,
              importance: payload.importance || 'medium',
              category: payload.category || 'other',
              description: payload.description || '',
              status: 'not started',
              subtasks: [],
              aiPriorityScore: 50,
              aiReasoning: 'Created via Deadline Guardian Copilot.',
              scheduledTime: null,
              createdAt: new Date().toISOString()
            };
            tasks.push(newTask);
            actionSummaries.push(`Proactively created new task: "${newTask.title}"!`);
            dbUpdated = true;
          }
        }

        if (dbUpdated) {
          await saveTasks(uid, tasks);
        }

        // Generate a natural summary response text
        const sumResponse = await getAI().models.generateContent({
          model: 'gemini-3.5-flash',
          contents: `The Copilot just carried out these actions: ${actionSummaries.join(', ')}.
Express this task update to the user in a very supportive, friendly, calm, stress-relieving response, mentioning what has been done and offering next tips.
Reference current task status: ${JSON.stringify(tasks.filter(t => t.status !== 'done').map(t => ({ title: t.title, dueDate: t.dueDate })))}`
        });
        finalAnswer = sumResponse.text || `I've successfully updated your tasks! Here's what I did: ${actionSummaries.join(' ')}`;
      }
    } catch (geminiError) {
      console.warn('Gemini Chat Copilot busy, generating highly supportive deterministic interactive responses.');

      const msgLower = message.toLowerCase();
      const activeList = tasks.filter(t => t.status !== 'done');
      
      // Look for completion requests: "mark ... as done" or "complete ..."
      let foundComplete = false;
      if (msgLower.includes('done') || msgLower.includes('complete') || msgLower.includes('finish')) {
        for (const t of activeList) {
          const tKeywords = t.title.toLowerCase().split(/\s+/);
          // check if user message contains any substantial words from task title
          const matchedWords = tKeywords.filter(word => word.length > 3 && msgLower.includes(word));
          if (matchedWords.length > 0) {
            const index = tasks.findIndex(item => item.id === t.id);
            if (index !== -1) {
              tasks[index].status = 'done';
              tasks[index].aiPriorityScore = 10;
              tasks[index].aiReasoning = 'Task marked completed!';
              await saveTasks(uid, tasks);
              dbUpdated = true;
              finalAnswer = `✨ I detected that you want to check off "${t.title}". I have marked it completed! Excellent work keeping yourself ahead of deadlines. What can we knock out next?`;
              foundComplete = true;
              break;
            }
          }
        }
      }

      if (!foundComplete) {
        if (msgLower.includes('urgent') || msgLower.includes('do') || msgLower.includes('now') || msgLower.includes('priority')) {
          if (activeList.length > 0) {
            // Sort active by priority
            const sortedByPriority = [...activeList].sort((a,b) => b.aiPriorityScore - a.aiPriorityScore);
            const apexTask = sortedByPriority[0];
            finalAnswer = `🌿 Based on our Guardian algorithms, your absolute highest-priority milestone is **"${apexTask.title}"** (calculated Risk score: ${apexTask.aiPriorityScore}%). It has around ${apexTask.estimatedEffort} minutes of active effort remaining. I highly suggest settling this block first to maintain absolute peace of mind!`;
          } else {
            finalAnswer = `😊 You have absolutely no active deadlines outstanding right now! Celebrate this clean slate or use the input tool to add standard tasks you want to stay ahead of.`;
          }
        } else if (msgLower.includes('short') || msgLower.includes('30') || msgLower.includes('quick') || msgLower.includes('minutes') || msgLower.includes('knock out')) {
          const shortTasks = activeList.filter(t => t.estimatedEffort <= 45);
          if (shortTasks.length > 0) {
            finalAnswer = `⚡ Having just a small time block is perfect! You can quickly settle **"${shortTasks[0].title}"** (estimated duration only ${shortTasks[0].estimatedEffort} mins). Knocking this small check off outstanding lists is wonderful to build momentum!`;
          } else if (activeList.length > 0) {
            finalAnswer = `You have active tasks, but even the shortest is estimated at **"${activeList[0].title}"** (${activeList[0].estimatedEffort} minutes). You could split it into smaller check steps and tackle step 1 right now!`;
          } else {
            finalAnswer = `😊 All your tracks are clean right now! Excellent timeline control.`;
          }
        } else {
          // Standard friendly stress-relieving copilot reply
          finalAnswer = `🍵 Hello! Our primary generative model is currently experiencing peak traffic, but my **Offline Stress-Defense Guardian** safeguards are live and shielding your deadlines. 

I'm standing by to assist with these task status controls:
- Add tasks naturally via our voice input bar
- Click "AI Risk Scoring" to recalculate hazard buffer guidelines
- Ask me to complete tasks by typing "mark [task title] done"!

How are you holding up today? Let's tackle it cleanly block-by-block!`;
        }
      }
    }

    res.json({
      reply: finalAnswer,
      tasks: await getTasks(uid) // Send latest tasks back so frontend can live update state!
    });
  } catch (error: any) {
    console.error('Chat Assistant error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Serve static elements or start Vite middleware logic
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Deadline Guardian] Server live at http://localhost:${PORT}`);
  });
}

startServer();
