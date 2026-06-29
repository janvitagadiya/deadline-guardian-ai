import React, { useState, useEffect, useRef } from 'react';
import { 
  Calendar, 
  Plus, 
  Bot, 
  Sparkles, 
  AlertTriangle, 
  CheckCircle, 
  Clock, 
  ChevronRight, 
  Mic, 
  MicOff,
  Filter, 
  RefreshCw, 
  CornerDownRight, 
  Trash2, 
  CheckCircle2, 
  SlidersHorizontal,
  X,
  MessageSquare,
  AlertCircle
} from 'lucide-react';
import { Task, SubTask, ChatMessage, ImportanceLevel, TaskStatus, TaskCategory } from './types';
import StatsBanner from './components/StatsBanner';
import { CalendarDays } from "lucide-react";
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);

export default function App() {
  // State management
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [recomputing, setRecomputing] = useState<boolean>(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'due' | 'priority'>('priority');

  // New task manual form
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState<string>('');
  const [newDesc, setNewDesc] = useState<string>('');
  const [newDueDate, setNewDueDate] = useState<string>('');
  const [newEffort, setNewEffort] = useState<number>(30); // in minutes
  const [newImportance, setNewImportance] = useState<ImportanceLevel>('medium');
  const [newCategory, setNewCategory] = useState<TaskCategory>('work');

  // Quick-add natural text input
  const [quickAddText, setQuickAddText] = useState<string>('');
  const [quickAddLoading, setQuickAddLoading] = useState<boolean>(false);
  
  // Microphone / Voice Search representation
  const [isListening, setIsListening] = useState<boolean>(false);
  const [speechError, setSpeechError] = useState<string | null>(null);

  // Assistant sidebar chat state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      sender: 'assistant',
      text: "Hi! I'm your Deadline Guardian companion. I proactively analyze your tasks and deadlines. Ask me things like \"what is most urgent?\" or say \"mark presentation done\" or \"add buy paper tomorrow at 3pm\" directly!",
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    }
  ]);
  const [userInput, setUserInput] = useState<string>('');
  const [assistantLoading, setAssistantLoading] = useState<boolean>(false);
  const [showChatPanel, setShowChatPanel] = useState<boolean>(true);

  // Interactive scheduler dragging/overriding state
  const [schedulerDraggingTask, setSchedulerDraggingTask] = useState<Task | null>(null);

  const chatEndRef = useRef<HTMLDivElement>(null);

  // Anonymous authentication on mount
  const [userUid, setUserUid] = useState<string | null>(null);

  useEffect(() => {
    // Retrieve or generate a local client UID immediately to guarantee instant app loading and 100% uptime
    let localUid = localStorage.getItem('app_user_uid');
    if (!localUid) {
      localUid = 'user_' + Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
      localStorage.setItem('app_user_uid', localUid);
    }
    setUserUid(localUid);

    // Keep the standard auth observer in case Google login or other providers are used, without triggering anonymous auth errors
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        setUserUid(user.uid);
      }
    });
    return () => unsubscribe();
  }, []);

  // Fetch tasks only after user is authenticated
  useEffect(() => {
    if (userUid) {
      fetchTasks();
    }
  }, [userUid]);

  // Sync scroll on chat messages safely
  useEffect(() => {
    try {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      console.warn('Scroll into view restricted or unsupported:', err);
    }
  }, [chatMessages]);

  const fetchTasks = async () => {
    try {
      const res = await fetch('/api/tasks', {
        headers: {
          'x-user-uid': userUid || ''
        }
      });
      const data = await res.json();
      if (Array.isArray(data)) {
        setTasks(data);
      }
    } catch (e) {
      console.error('Error fetching tasks', e);
    } finally {
      setLoading(false);
    }
  };

  // Recompute priorities and reasoning using Gemini calculations
  const triggerRecompute = async () => {
    setRecomputing(true);
    try {
      const res = await fetch('/api/tasks/recompute-priorities', {
        method: 'POST',
        headers: {
          'x-user-uid': userUid || ''
        }
      });
      const data = await res.json();
      if (Array.isArray(data)) {
        setTasks(data);
      }
    } catch (e) {
      console.error('Error recomputing calculations', e);
    } finally {
      setRecomputing(false);
    }
  };

  // Generate beautiful Daily hourly blocks via Gemini constraints matching 8am–10pm
  const triggerGenerateSchedule = async () => {
    setRecomputing(true);
    try {
      const res = await fetch('/api/tasks/generate-schedule', {
        method: 'POST',
        headers: {
          'x-user-uid': userUid || ''
        }
      });
      const data = await res.json();
      if (Array.isArray(data)) {
        setTasks(data);
      }
    } catch (e) {
      console.error('Error scheduling allocations', e);
    } finally {
      setRecomputing(false);
    }
  };

  // Create a manual task
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newDueDate) return;

    try {
      setLoading(true);
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-user-uid': userUid || ''
        },
        body: JSON.stringify({
          title: newTitle,
          description: newDesc,
          dueDate: newDueDate,
          estimatedEffort: newEffort,
          importance: newImportance,
          category: newCategory
        })
      });
      if (res.ok) {
        // Reset manual form fields
        setNewTitle('');
        setNewDesc('');
        setNewDueDate('');
        setNewEffort(30);
        setShowAddForm(false);
        // Automatically fetch and recalculate risk score rankings
        await fetchTasks();
        await triggerRecompute();
      }
    } catch (err) {
      console.error('Error creating task', err);
    } finally {
      setLoading(false);
    }
  };

  // Quick NLP add parsing flow
  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickAddText.trim()) return;

    setQuickAddLoading(true);
    try {
      const res = await fetch('/api/tasks/quick-add', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-user-uid': userUid || ''
        },
        body: JSON.stringify({ 
          text: quickAddText,
          refDate: new Date().toISOString()
        })
      });
      const data = await res.json();
      if (data.success && data.task) {
        setQuickAddText('');
        // Notify user about creation success
        const notificationMsg: ChatMessage = {
          id: `notif-${Date.now()}`,
          sender: 'assistant',
          text: `✨ Proactively parsed and generated your task: "${data.task.title}" (Due: ${new Date(data.task.dueDate).toLocaleString()}, Effort: ${data.task.estimatedEffort} mins). Let me recalculate priorities for you.`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        setChatMessages(prev => [...prev, notificationMsg]);
        // Re-calculate task models
        await fetchTasks();
        await triggerRecompute();
      }
    } catch (err) {
      console.error('NLP addition failed', err);
    } finally {
      setQuickAddLoading(false);
    }
  };

  // Speech Recognition wrapper for Natural Text Voice Assistant Input
  const handleVoiceInput = () => {
    try {
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      if (!SpeechRecognition) {
        setSpeechError('Web Speech API is not supported in this frame environment.');
        return;
      }

      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.lang = 'en-US';
      recognition.interimResults = false;

      recognition.onstart = () => {
        setIsListening(true);
        setSpeechError(null);
      };

      recognition.onerror = (event: any) => {
        console.error('Speech recognition error', event);
        setSpeechError('Could not process voice properly.');
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognition.onresult = (event: any) => {
        if (event.results && event.results[0] && event.results[0][0]) {
          const transcript = event.results[0][0].transcript;
          setQuickAddText(transcript);
        }
      };

      recognition.start();
    } catch (err: any) {
      console.error('Speech recognition initiation error:', err);
      setSpeechError('Speech recognition is not allowed or supported in this browser frame.');
      setIsListening(false);
    }
  };

  // Delete a tasks list item
  const handleDeleteTask = async (id: string) => {
    try {
      await fetch(`/api/tasks/${id}`, { 
        method: 'DELETE',
        headers: {
          'x-user-uid': userUid || ''
        }
      });
      setTasks(prev => prev.filter(t => t.id !== id));
    } catch (err) {
      console.error('Delete task failed', err);
    }
  };

  // Toggle tasks check status on standard toggle checkbox trigger
  const handleToggleStatus = async (task: Task) => {
    const nextStatus: TaskStatus = task.status === 'done' ? 'not started' : 'done';
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json',
          'x-user-uid': userUid || ''
        },
        body: JSON.stringify({ status: nextStatus })
      });
      if (res.ok) {
        await fetchTasks();
        // Immediately run scoring model values updates
        await triggerRecompute();
      }
    } catch (err) {
      console.error('Toggle status error', err);
    }
  };

  // Perform AI break-down subtasks calculation steps
  const handleBreakTaskDown = async (id: string) => {
    try {
      // Show intermediate calculation loader state
      setTasks(prev => prev.map(t => t.id === id ? { ...t, aiReasoning: 'Generating step checklist breakdown...' } : t));
      const res = await fetch(`/api/tasks/${id}/breakdown`, { 
        method: 'POST',
        headers: {
          'x-user-uid': userUid || ''
        }
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.subtasks)) {
        await fetchTasks();
      }
    } catch (e) {
      console.error('Error generating breakdowns', e);
    }
  };

  // Toggle checklist subtasks completions
  const handleToggleSubtask = async (task: Task, subtaskId: string) => {
    const updatedSubtasks = task.subtasks.map(st => {
      if (st.id === subtaskId) {
        return { ...st, completed: !st.completed };
      }
      return st;
    });

    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json',
          'x-user-uid': userUid || ''
        },
        body: JSON.stringify({ subtasks: updatedSubtasks })
      });
      if (res.ok) {
        // Direct local update to avoid full reload delay on simple click
        setTasks(prev => prev.map(t => t.id === task.id ? { ...t, subtasks: updatedSubtasks } : t));
      }
    } catch (err) {
      console.error('Subtask toggle failed', err);
    }
  };

  // Send feedback chat input triggers to AI helper assistant
  const handleSendChatMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userInput.trim()) return;

    const userMsgText = userInput;
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      text: userMsgText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setChatMessages(prev => [...prev, userMsg]);
    setUserInput('');
    setAssistantLoading(true);

    try {
      const res = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-user-uid': userUid || ''
        },
        body: JSON.stringify({
          message: userMsgText,
          chatHistory: chatMessages
        })
      });
      const data = await res.json();
      if (data.reply) {
        const replyMsg: ChatMessage = {
          id: `assistant-${Date.now()}`,
          sender: 'assistant',
          text: data.reply,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        setChatMessages(prev => [...prev, replyMsg]);
      }
      if (data.tasks && Array.isArray(data.tasks)) {
        // If interactive actions updated databases state, instantly show latest
        setTasks(data.tasks);
      }
    } catch (e) {
      console.error('Chat error', e);
      const errReply: ChatMessage = {
        id: `err-${Date.now()}`,
        sender: 'assistant',
        text: 'Sorry, I hit a slight connection wrinkle. Please make sure your server is online and try again!',
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      setChatMessages(prev => [...prev, errReply]);
    } finally {
      setAssistantLoading(false);
    }
  };

  // Overriding a schedule hour block through simple interactive selector click
  const handleAssignTimeSlot = async (taskId: string, slotTime: string | null) => {
    try {
      const res = await fetch(`/api/tasks/${taskId}`, {
        method: 'PUT',
        headers: { 
          'Content-Type': 'application/json',
          'x-user-uid': userUid || ''
        },
        body: JSON.stringify({ scheduledTime: slotTime })
      });
      if (res.ok) {
        fetchTasks();
      }
    } catch (err) {
      console.error('Re-assigning slot failed', err);
    }
  };

  // Drag-and-drop HTML5 support for schedule blocks
  const handleDragStart = (e: React.DragEvent, task: Task) => {
    try {
      setSchedulerDraggingTask(task);
      if (e.dataTransfer) {
        e.dataTransfer.setData('text/plain', task.id);
      }
    } catch (err) {
      console.warn('Drag start error: dataTransfer restricted in this environment.', err);
    }
  };

  const handleDrop = async (e: React.DragEvent, targetSlot: string) => {
    try {
      e.preventDefault();
      let taskId = '';
      if (e.dataTransfer) {
        taskId = e.dataTransfer.getData('text/plain');
      }
      taskId = taskId || (schedulerDraggingTask ? schedulerDraggingTask.id : '');
      if (!taskId) return;

      await handleAssignTimeSlot(taskId, targetSlot);
    } catch (err) {
      console.warn('Drop handler error:', err);
    } finally {
      setSchedulerDraggingTask(null);
    }
  };

  const currentThemeAccentColor = 'text-blue-600 bg-blue-50 border-blue-100 hover:bg-blue-100';

  // Compute "At Risk" section items dynamically: remaining time vs estimated duration hours
  const activeTasks = tasks.filter(t => t.status !== 'done');
  
  const atRiskTasks = activeTasks.filter(t => {
    const dueTime = Date.parse(t.dueDate);
    const timeLeftMinutes = (dueTime - Date.now()) / (1000 * 60);
    // Flag if task takes more time than remaining time, or remaining time is less than effort + 2 hours slack
    return timeLeftMinutes <= (t.estimatedEffort + 120); // within effort + 2 hours headroom limit
  });

  // Today's Plan: Top tasks sorted either by AI priority or due date in neat ordered container
  const todaysPlan = [...activeTasks]
    .sort((a, b) => b.aiPriorityScore - a.aiPriorityScore)
    .slice(0, 3); // top 3 highly critical items for today's optimal focus

  // Filter tasks based on selected visual toggles
  const filteredTasks = tasks.filter(t => {
    const matchesCategory = categoryFilter === 'all' || t.category === categoryFilter;
    const matchesStatus = statusFilter === 'all' || t.status === statusFilter;
    return matchesCategory && matchesStatus;
  });

  // Sort tasks
  const sortedTasks = [...filteredTasks].sort((a, b) => {
    if (sortBy === 'priority') {
      return b.aiPriorityScore - a.aiPriorityScore;
    } else {
      return Date.parse(a.dueDate) - Date.parse(b.dueDate);
    }
  });

  // Schedule Grid: 08:00 to 22:00 rows mapping
  const timeBlocks = [
    '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', 
    '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans antialiased text-slate-800" id="applet-container">
      
      {/* Visual Navigation Bar */}
     <header className="sticky top-0 z-40 bg-[#F8F7F4]/95 backdrop-blur-md border-b border-[#E7E2D8] px-8 py-5 flex items-center justify-between shadow-sm">
        <div className="flex items-center space-x-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#155E63] text-white shadow-md shadow-[#155E63]/20">
            <Sparkles className="h-5 w-5" id="header-sparkles-icon" />
          </div>
          <div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-[#1F2937]" id="app-title-main">Deadline Guardian</h1>
            <p className="mt-1 text-sm text-[#6B7280] tracking-wide">Empathetic AI Proactive Schedulers</p>
          </div>
        </div>

        <div className="flex items-center space-x-3">
          <button 
            onClick={triggerRecompute}
            disabled={recomputing}
            className="flex items-center space-x-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#EAF4F3] text-[#155E63] border-[#C9DDD9] hover:bg-[#DDEDEA] transition-all disabled:opacity-50"
            title="Recalculate hazard metric matrices and risk factors using Gemini"
            id="recompute-rankings-btn"
          >
            <RefreshCw className={`h-3 w-3 ${recomputing ? 'animate-spin' : ''}`} />
            <span>AI Risk Scoring</span>
          </button>

          <button 
            onClick={triggerGenerateSchedule}
            disabled={recomputing}
            className="flex items-center space-x-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#F7EFE6] text-[#C58B5A] border-[#E7D7C5] hover:bg-[#F2E5D6] transition-all disabled:opacity-50"
            title="Auto分配 items in best fitting hourly targets"
            id="re-allocate-btn"
          >
            <Calendar className="h-3 w-3" />
            <span>Smart Schedule</span>
          </button>

          <button
            onClick={() => setShowChatPanel(!showChatPanel)}
            className={`flex items-center space-x-2 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all border ${
              showChatPanel 
                ? 'bg-[#155E63] text-white border-[#155E63] shadow-md' 
                : 'bg-white text-[#374151] border-[#E5E7EB] hover:bg-[#F8F7F4]'
            }`}
            id="toggle-panel-btn"
          >
            <Bot className="h-4 w-4" />
            <span className="hidden sm:inline">Copilot Panel</span>
          </button>
        </div>
      </header>

      {/* Main Content Layout Grid */}
      <div className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-4 gap-6" id="dashboard-layout">
        
        {/* Left 3 Columns: Panels, Schedules, Lists */}
        <div className="lg:col-span-3 space-y-6 flex flex-col" id="col-panels">
          
          {/* Quick Metrics & Overall Guardian Health */}
          <StatsBanner tasks={tasks} />

          {/* Quick-Add Bar with Microphone Option */}
          <section className="bg-white rounded-2xl border border-[#d9e5e3] shadow-md p-6" id="quick-add-section">
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-800 mb-4">
              <Sparkles className="h-5 w-5 text-teal-600" />
              <span>Smart Task Capture</span>
              <p className="mt-1 text-sm text-slate-500">
                  Describe your task naturally or use your voice. Deadline Guardian will understand deadlines, duration, and priority automatically.
              </p>
            </h3>
            
            <form onSubmit={handleQuickAdd} className="flex flex-col sm:flex-row space-y-2 sm:space-y-0 sm:space-x-2">
              <div className="relative flex-1">
                <input 
                  type="text"
                  value={quickAddText}
                  onChange={(e) => setQuickAddText(e.target.value)}
                  placeholder='e.g., "Submit work essay by Thursday noon, will require 3 hours of focus"'
                  className="w-full rounded-xl border border-slate-200 bg-[#FCFBF8] px-4 py-3 pr-12 text-sm text-slate-800 placeholder:text-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-100 outline-none transition-all"
                  disabled={quickAddLoading}
                  id="nlp-sentence-input"
                />
                
                {/* Micro Input trigger for speech integrations */}
                <button
                  type="button"
                  onClick={handleVoiceInput}
                  disabled={quickAddLoading}
                  className={`absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-md transition-all ${
                    isListening 
                      ? 'bg-teal-600 text-white animate-pulse' 
                      : 'text-slate-400 hover:text-teal-700 hover:bg-teal-50'
                  }`}
                  title="Speak your task notes in natural language"
                  id="mic-integration-btn"
                >
                  {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>
              </div>

              <button
                type="submit"
                disabled={quickAddLoading || !quickAddText.trim()}
                className="px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white font-semibold text-sm rounded-xl transition-all flex items-center justify-center space-x-1.5 disabled:opacity-50"
                id="nlp-submit-btn"
              >
                {quickAddLoading ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    <span>Quick Parse</span>
                  </>
                )}
              </button>
            </form>

            {speechError && (
              <p className="text-xs text-red-500 mt-2 font-medium flex items-center space-x-1">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>{speechError}</span>
              </p>
            )}
            
            <div className="mt-4 rounded-xl bg-teal-50 border border-teal-100 px-4 py-3 text-sm text-slate-600 flex items-start gap-2">
    <Sparkles className="h-4 w-4 mt-0.5 text-teal-600"/>
    <span>
       💡 Gemini automatically extracts deadlines, duration, category, and urgency from your natural language.
    </span>
</div>
          </section>

          {/* Today's High-Level Gemini ordered strategy list & warnings */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6" id="plan-and-risk">
            
            {/* Today's Focus Action Plan */}
            <div className="bg-white rounded-3xl border border-stone-200 p-6 shadow-sm hover:shadow-md transition-all duration-300 flex flex-col" id="panel-todays-plan">
              <div className="flex items-center justify-between mb-3">
                <h2 className="flex items-center gap-2 text-lg font-semibold text-stone-800 font-display">
                  <CheckCircle className="h-5 w-5 text-primary" id="focus-plan-icon" />
                  <span>Today's Strategy Blueprint</span>
                </h2>
                <span className="rounded-full bg-primary/10 text-primary text-xs font-semibold px-3 py-1">AI Ordered</span>
              </div>

              {todaysPlan.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-6 text-center">
                  <p className="text-sm text-slate-400 italic">No tasks outstanding today. Start adding tasks or ask the Copilot to find suggestions!</p>
                </div>
              ) : (
                <div className="space-y-3 flex-1 overflow-y-auto">
                  {todaysPlan.map((t, idx) => (
                    <div key={t.id} className="group bg-stone-50 hover:bg-white border border-stone-200 rounded-2xl p-4 flex gap-4 transition-all duration-300 hover:shadow-md hover:-translate-y-1">
                      <div className="flex flex-col items-center justify-center h-6 w-6 rounded-full bg-primary/10 text-primary text-xs font-bold font-display">
                        {idx + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="text-base font-semibold text-stone-800">{t.title}</h4>
                        <p className="text-xs text-stone-500 flex items-center gap-1 mt-1 flex items-center space-x-1 mt-0.5">
                          <Clock className="h-3 w-3 flex-shrink-0 text-slate-400" />
                          <span>{t.estimatedEffort} min commit | Due inside {Math.max(0, Math.round((Date.parse(t.dueDate) - Date.now()) / (1000 * 60 * 60)))} hrs</span>
                        </p>
                        <div className="mt-3 rounded-xl bg-primary/5 border border-primary/10 px-3 py-2 flex gap-2">
                         <Sparkles className="h-4 w-4 text-primary mt-0.5 flex-shrink-0"/>
                           <p className="text-sm text-stone-600 leading-relaxed">
                               {t.aiReasoning}
                           </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* "At Risk" Section (Proactive flagging of tight timelines) */}
            <div className="bg-white/90 backdrop-blur-sm p-6 rounded-3xl border border-stone-200 shadow-md flex flex-col" id="panel-at-risk">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-base font-bold font-display text-slate-900 flex items-center space-x-2">
                  <AlertTriangle className="text-orange-500 h-5 w-5" id="at-risk-icon" />
                  <span>Proactive Timelines Check</span>
                </h2>
                <span className={`text-xs font-semibold px-3 py-1 rounded-full ${atRiskTasks.length > 0 ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'}`}>
                  ⚠ {atRiskTasks.length} Active Risks
                </span>
              </div>

              {atRiskTasks.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center py-6 text-center">
                  <p className="text-emerald-600 text-sm font-medium">✨ All current tasks carry plenty of timeline headroom. Excellent pace!</p>
                </div>
              ) : (
                <div className="space-y-3 flex-1 overflow-y-auto">
                  {atRiskTasks.map(t => {
                    const relativeHoursLeft = Math.round((Date.parse(t.dueDate) - Date.now()) / (1000 * 60 * 60));
                    return (
                      <div key={t.id} className="group p-4 rounded-2xl border border-orange-200 bg-gradient-to-r from-orange-50 to-white hover:shadow-md transition-all duration-300 flex items-start space-x-4">
                        <div className="w-10 h-10 rounded-xl bg-orange-100 flex items-center justify-center text-orange-600 shadow-sm flex-shrink-0 mt-0.5">
                          <AlertTriangle className="h-4 w-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h4 className="text-base font-semibold text-slate-900 truncate leading-snug">{t.title}</h4>
                          <span className="inline-flex items-center mt-2 px-2.5 py-1 rounded-full bg-orange-100 text-orange-700 text-[11px] font-semibold">
                            High Priority
                          </span>
                         <p className="text-sm text-slate-600 mt-2 leading-relaxed">
                                    Estimated effort: <strong className="text-slate-900"> {t.estimatedEffort} mins </strong>

                               <span className="mx-2 text-slate-300">•</span>

                               Deadline:

                              <strong className="text-orange-600">
                              {relativeHoursLeft < 0 ? "Overdue" : `${relativeHoursLeft} hrs left`}
                              </strong>
                          </p>
                          <div className="mt-3 rounded-xl bg-white border border-orange-100 px-3 py-2">
                           <p className="text-xs text-slate-500">
                             💡 AI Recommendation
                           </p>

                          <p className="text-sm text-slate-700 mt-1">
                            Start this task within the next hour to avoid deadline pressure.
                          </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

          </div>

          {/* Core Tasks management filter view panel */}
         <section className="bg-white rounded-3xl border border-stone-200 shadow-md p-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4" id="task-filter-header">
              <div>
                <h2 className="flex items-center gap-2 text-xl font-semibold font-display text-stone-800" id="tasks-header-title">Active Tasks</h2>
                <p className="mt-1 text-sm text-stone-500 leading-relaxed">Track, organize and manage every deadline in one place. Break large tasks into actionable steps with AI assistance.</p>
              </div>

              <div className="flex flex-wrap items-center gap-2" id="task-filters-row">
                {/* Category filters */}
                <select 
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-xl bg-stone-50 border border-stone-200 px-3 py-2 text-sm font-medium text-stone-700 transition-all hover:border-primary focus:border-primary focus:ring-2 focus:ring-primary/10 outline-none text-slate-700 focus:outline-hidden focus:ring-1 focus:ring-blue-500 text-ellipsis"
                  title="Filter categories"
                  id="category-filter-select"
                >
                  <option value="all">📁 All Categories</option>
                  <option value="study">🎓 Study</option>
                  <option value="work">💼 Work</option>
                  <option value="personal">🏡 Personal</option>
                  <option value="bills">💳 Bills</option>
                  <option value="interview">👔 Interview</option>
                  <option value="other">📦 Other</option>
                </select>

                {/* Status filters */}
                <select 
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-semibold  text-slate-700 focus:outline-hidden"
                  title="Filter state status"
                  id="status-filter-select"
                >
                  <option value="all">⚡ All Statuses</option>
                  <option value="not started">Not Started</option>
                  <option value="in progress">In Progress</option>
                  <option value="done">Completed</option>
                </select>

                {/* Sort Option code toggle */}
                <span className="h-5 w-px bg-stone-300" />

                <button
                  onClick={() => setSortBy(sortBy === 'due' ? 'priority' : 'due')}
                  className="px-2.5 py-1.5 text-sm font-bold rounded-xl border border-slate-200 bg-stone-50 text-slate-700 flex items-center space-x-1 shadow-2xs hover:bg-primary/5"
                  id="sort-toggle-btn"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>Sort: {sortBy === 'priority' ? 'AI Priority' : 'Due Date'}</span>
                </button>

                {/* Manual form visibility button */}
                <button
                  onClick={() => setShowAddForm(!showAddForm)}
                  className="px-4 py-2 rounded-xl bg-primary hover:bg-primary-dark text-white text-sm font-semibold flex items-center gap-2 shadow-sm hover:shadow-md transition-all duration-300"
                  title="Show manual creation parameters fields"
                  id="show-manual-form-btn"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Manual Task</span>
                </button>
              </div>
            </div>

            {/* Manual creation state modal or subheader form */}
            {showAddForm && (
              <form onSubmit={handleCreateTask} className="mb-6 p-6 bg-stone-50 rounded-3xl border border-stone-200 shadow-sm space-y-6 animate-fadeIn" id="manual-task-form">
                <div className="flex justify-between items-center pb-2 border-b border-slate-200">
                  <h4 className="text-sm font-semibold text-stone-700 font-display flex items-center gap-2">Create a New Task</h4>
                  <button type="button" onClick={() => setShowAddForm(false)} className="text-slate-400 hover:text-slate-600 p-1" id="close-form-btn">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="text-sm text-stone-500">
                  Fill in the details below to create a new task. You can always edit it later or let AI help you break it into smaller steps.
                </p>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-stone-700 mb-2" htmlFor="task-title-input">Title *</label>
                    <input 
                      type="text" 
                      required
                      placeholder="e.g. Chapter 4 study review notes"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl border border-stone-200 bg-white text-sm text-stone-800 outline-none transition-all focus:border-primary focus:ring-2 focus:ring-primary/10"
                      id="task-title-input"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-stone-700 text-slate-700 mb-2" htmlFor="task-duedate-input">Due Date & Time *</label>
                    <input 
                      type="datetime-local" 
                      required
                      value={newDueDate}
                      onChange={(e) => setNewDueDate(e.target.value)}
                      className="w-full px-4 py-3 rounded-xl border border-stone-200 bg-white text-sm text-stone-800 outline-none transition-all focus:border-primary focus:ring-2 focus:ring-primary/10"
                      id="task-duedate-input"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block ttext-sm font-medium text-stone-700 text-slate-700 mb-2" htmlFor="task-category-select">Category</label>
                    <select
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value as TaskCategory)}
                      className="w-full px-4 py-3 rounded-xl border border-stone-200 bg-white text-sm text-stone-800 outline-none transition-all focus:border-primary focus:ring-2 focus:ring-primary/10"
                      id="task-category-select"
                    >
                      <option value="study">Study</option>
                      <option value="work">Work</option>
                      <option value="personal">Personal</option>
                      <option value="bills">Bills</option>
                      <option value="interview">Interview</option>
                      <option value="other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-stone-700 text-slate-700 mb-2" htmlFor="task-effort-input">Estimated Commitment Effort (mins)</label>
                    <input 
                      type="number" 
                      value={newEffort}
                      onChange={(e) => setNewEffort(Number(e.target.value))}
                      className="w-full px-4 py-3 rounded-xl border border-stone-200 bg-white text-sm text-stone-800 outline-none transition-all focus:border-primary focus:ring-2 focus:ring-primary/10"
                      id="task-effort-input"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-stone-700 text-slate-700 mb-2" htmlFor="task-importance-select">Importance</label>
                    <select
                      value={newImportance}
                      onChange={(e) => setNewImportance(e.target.value as ImportanceLevel)}
                      className="w-full px-4 py-3 rounded-xl border border-stone-200 bg-white text-sm text-stone-800 outline-none transition-all focus:border-primary focus:ring-2 focus:ring-primary/10"
                      id="task-importance-select"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-stone-700 text-slate-700 mb-2" htmlFor="task-desc-textarea">Description</label>
                  <textarea 
                    rows={3}
                    placeholder="Provide additional details or references..."
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl border border-stone-200 bg-white text-sm text-stone-800 outline-none transition-all focus:border-primary focus:ring-2 focus:ring-primary/10"
                    id="task-desc-textarea"
                  />
                </div>

                <div className="flex justify-end space-x-2">
                  <button 
                    type="button" 
                    onClick={() => setShowAddForm(false)}
                    className="px-5 py-2.5 rounded-xl border border-stone-200 text-stone-600 text-sm font-medium hover:bg-stone-100 transition-all"
                    id="cancel-manual-task"
                  >
                    Cancel
                  </button>
                  <button 
                    type="submit" 
                    className="px-4 py-2 text-xs font-bold text-white bg-primary hover:bg-primary-dark rounded-xl text-sm font-semibold shadow-sm hover:shadow-md transition-all"
                    id="submit-manual-task"
                  >
                    Create Task
                  </button>
                </div>
              </form>
            )}

            {/* Active Items Table-Card layout */}
            {loading ? (
              <div className="py-20 flex flex-col items-center justify-center space-y-3">
                <RefreshCw className="h-8 w-8 text-blue-500 animate-spin" />
                <p className="text-sm font-medium text-slate-500">Scaffolding your secure interactive environment...</p>
              </div>
            ) : sortedTasks.length === 0 ? (
              <div className="py-16 text-center bg-slate-50/50 rounded-xl border border-dashed border-slate-200">
                <Sparkles className="h-8 w-8 text-slate-300 mx-auto mb-2" />
                <p className="text-sm text-slate-500 font-medium">No deadlines recorded matches these filter settings.</p>
                <button 
                  onClick={() => { setCategoryFilter('all'); setStatusFilter('all'); }} 
                  className="text-xs text-blue-600 font-bold mt-2"
                  id="reset-filter-link"
                >
                  Reset Active Filters
                </button>
              </div>
            ) : (
              <div className="space-y-4" id="tasks-list-nodes">
                {sortedTasks.map(task => {
                  const isDone = task.status === 'done';
                  const importanceColors = {
                    low: 'bg-emerald-100 text-emerald-700 border-emerald-200',
                    medium: 'bg-amber-100 text-amber-700 border-amber-200',
                    high: 'bg-orange-100 text-orange-700 border-orange-200'
                  };

                  return (
                    <div 
                      key={task.id} 
                      className={`p-5 rounded-3xl border transition-all duration-300 ${
                        isDone
                         ? 'bg-stone-50 border-stone-200 opacity-75'
                        : 'bg-white border-stone-200 hover:border-primary/30 hover:shadow-lg hover:-translate-y-1'
                      }`}
                      draggable={!isDone}
                      onDragStart={(e) => handleDragStart(e, task)}
                    >
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                        <div className="flex items-start space-x-3 flex-1 min-w-0">
                          {/* Complete status checkbox toggling */}
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(task)}
                            className={`p-1 mt-0.5 rounded-full transition-all border ${
                              isDone ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-stone-300 text-transparent hover:border-primary hover:bg-primary/5'
                            }`}
                            id={`toggle-task-state-${task.id}`}
                          >
                            <CheckCircle2 className="h-5 w-5" />
                          </button>

                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {/* Category label badge */}
                              <span className="text-[10px] bg-primary/10 font-semibold text-primary px-3 py-1 rounded-full uppercase tracking-wider">
                                {task.category}
                              </span>

                              {/* Importance label badge */}
                              <span className={`text-[10px] font-bold px-2 py-0.5 border rounded-full uppercase tracking-wider ${importanceColors[task.importance]}`}>
                                {task.importance}
                              </span>

                              {/* Target AI prioritizer score indicator metrics */}
                              <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                                task.aiPriorityScore > 80 
                                  ? 'bg-rose-100 text-rose-800' 
                                  : task.aiPriorityScore > 50 
                                    ? 'bg-amber-100 text-amber-800' 
                                    : 'bg-blue-100 text-blue-800'
                              }`} title="AI calculated priority score metrics index">
                                AI Score : {task.aiPriorityScore}%
                              </span>

                              {task.scheduledTime && (
                                <span className="text-[10px] bg-sky-50 text-sky-800 border border-sky-200 px-2 py-0.5 rounded-sm font-semibold flex items-center space-x-1">
                                  <Clock className="h-3 w-3" />
                                  <span>Allocated Slot {task.scheduledTime}</span>
                                </span>
                              )}
                            </div>

                            <h3 className={`text-lg font-semibold font-display mt-1.5 leading-normal ${isDone ? 'line-through text-slate-400' : 'text-stone-800'}`}>
                              {task.title}
                            </h3>

                            {task.description && (
                              <p className="text-xs text-slate-500 mt-1 pl-1 border-l-4 border-primary/20 border-slate-200">
                                {task.description}
                              </p>
                            )}

                            {/* Proactive supporting AI advice content block */}
                            {!isDone && (
                              <p className="mt-3 rounded-2xl bg-primary/5 border border-primary/10 px-4 py-3">
                                ✨ AI Recommendation {task.aiReasoning}
                              </p>
                            )}

                            {/* Custom breakdowns checklist section */}
                            {task.subtasks && task.subtasks.length > 0 && (
                              <div className="mt-3 pl-3 space-y-2 border-l-2 border-primary/20">
                                <h5 className="text-[10px] font-extrabold uppercase text-slate-400 tracking-wider">AI Action Plan</h5>
                                <div className="space-y-1.5">
                                  {task.subtasks.map(sub => (
                                    <label 
                                      key={sub.id} 
                                      className="flex items-center space-x-2 text-xs font-medium text-slate-600 hover:text-slate-800 cursor-pointer"
                                    >
                                      <input 
                                        type="checkbox" 
                                        checked={sub.completed}
                                        onChange={() => handleToggleSubtask(task, sub.id)}
                                        className="rounded-sm text-blue-600 focus:ring-blue-400 focus:ring-0"
                                      />
                                      <span className={sub.completed ? 'line-through text-slate-400' : ''}>{sub.title}</span>
                                    </label>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Interactive edit, trigger subtask breakdown, destroy buttons */}
                        <div className="flex md:flex-col items-center gap-2 justify-end">
                          <span className="text-xs font-semibold text-slate-500 flex items-center space-x-1 whitespace-nowrap bg-stone-50 border border-slate-100 px-2 py-1 rounded-xl">
                            <Clock className="h-3 w-3" />
                            <span>{task.estimatedEffort}m effort</span>
                          </span>

                          <span className="text-xs font-semibold text-slate-500 flex items-center space-x-1 whitespace-nowrap bg-stone-50 border border-slate-100 px-2 py-1 rounded-xl">
                            <Calendar className="h-3 w-3" />
                            <span>{new Date(task.dueDate).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                          </span>

                          <div className="flex items-center space-x-1.5 mt-1 md:mt-0">
                            {(!task.subtasks || task.subtasks.length === 0) && (
                              <button
                                onClick={() => handleBreakTaskDown(task.id)}
                                className="px-2.5 py-1 text-[11px] font-bold text-primary bg-primary/10 border border-primary/20 hover:bg-primary/20 rounded-xl transition-all whitespace-nowrap flex items-center space-x-1"
                                id={`breakdown-btn-${task.id}`}
                              >
                                <Sparkles className="h-3 w-3" />
                                <span>Break it down</span>
                              </button>
                            )}

                            <button
                              onClick={() => handleDeleteTask(task.id)}
                              className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-orange-50 rounded-xl transition-all"
                              title="Delete task completely"
                              id={`delete-btn-${task.id}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Daily Schedule block display view */}
          <section className="bg-white p-5 rounded-2xl border border-slate-100 shadow-sm" id="daily-schedule-view">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold font-display text-stone-800 flex items-center gap-2 id=daily-schedule-title"> <CalendarDays className="h-5 w-5 text-primary" /><span>Daily Focus Schedule</span></h2>
                <p className="text-xs text-slate-500 font-medium">Drag tasks into your preferred focus blocks, or let AI build an optimized schedule.</p>
              </div>
              <button 
                onClick={triggerGenerateSchedule}
                className="px-3 py-1.5 text-xs bg-primary/10 text-primary hover:bg-primary/20 font-bold rounded-xl border border-primary/20 transition-all flex items-center space-x-1"
                id="allocate-slots-btn"
              >
                <Sparkles className="h-3 w-3 text-primary animate-pulse" />
                <span>AI Auto slots Allocation</span>
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" id="drag-drop-view-parent">
              
              {/* Timeline slots hourly mapping */}
              <div className="lg:col-span-2 space-y-3 max-h-96 overflow-y-auto pr-1" id="timeline-hours-column">
                {timeBlocks.map(slot => {
                  // Find if any task matches this allocation time slot
                  const assignedTask = tasks.find(t => t.scheduledTime === slot && t.status !== 'done');

                  return (
                    <div 
                      key={slot}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => handleDrop(e, slot)}
                      className={`p-4 rounded-2xl border border-dashed transition-all flex items-center justify-between ${
                        assignedTask 
                          ? 'bg-primary/5 border-primary/20' 
                          : 'bg-stone-50 border-stone-200 hover:bg-white hover:border-primary/20'
                      }`}
                    >
                      <div className="flex items-center space-x-3 flex-1 min-w-0">
                        <span className="text-xs font-mono font-bold text-primary bg-stone-100 px-2 py-0.5 rounded-full border border-slate-100 shadow-3xs">{slot}</span>
                        {assignedTask ? (
                          <div className="flex-1 truncate">
                            <span className="text-xs font-semibold text-stone-800 tracking-tight block truncate font-display">
                              {assignedTask.title}
                            </span>
                            <span className="text-[10px] text-slate-400 font-semibold block uppercase">
                              {assignedTask.category} • Estimate {assignedTask.estimatedEffort}m • Score {assignedTask.aiPriorityScore}%
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 italic font-medium">Available focus block</span>
                        )}
                      </div>

                      {assignedTask && (
                        <button
                          type="button"
                          onClick={() => handleAssignTimeSlot(assignedTask.id, null)}
                          className="p-1 text-slate-400 hover:text-orange-600 hover:bg-white rounded-md transition-all self-center"
                          title="Free up time slot allocation"
                          id={`clear-slot-${slot}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Unallocated active options sidebar */}
              <div className="bg-stone-50 p-3 rounded-2xl border border-stone-200 max-h-96 overflow-y-auto flex flex-col" id="unallocated-column">
                <span className="text-xs uppercase font-extrabold text-slate-400 mb-2.5 tracking-wider block">Ready to Schedule</span>
                
                {tasks.filter(t => t.status !== 'done' && !t.scheduledTime).length === 0 ? (
                  <p className="text-slate-400 italic text-xs my-auto text-center font-medium py-10">
                    All tasks assigned hourly blocked targets or complete. Great scheduling!
                  </p>
                ) : (
                  <div className="space-y-2">
                    {tasks.filter(t => t.status !== 'done' && !t.scheduledTime).map(t => (
                      <div
                        key={t.id}
                        draggable
                        onDragStart={(e) => handleDragStart(e, t)}
                        className="bg-white p-2.5 rounded-xl border border-slate-200 cursor-grab hover:border-primary/20 hover:shadow-md active:cursor-grabbing"
                      >
                        <h5 className="text-xs font-bold text-slate-800 truncate">{t.title}</h5>
                        <p className="text-[10px] text-slate-400 uppercase mt-0.5">
                          {t.category} • {t.estimatedEffort}m • Score {t.aiPriorityScore}%
                        </p>
                        
                        {/* Selector fall-back options for tablet/phone sizing where drag drop fails */}
                        <div className="mt-1.5 pt-1.5 border-t border-slate-100 flex items-center justify-between">
                          <span className="text-[9px] uppercase tracking-wider font-extrabold text-blue-500">Move to:</span>
                          <select
                            onChange={(e) => {
                              if (e.target.value) handleAssignTimeSlot(t.id, e.target.value);
                            }}
                            className="text-[9px] py-0.5 rounded-sm border border-slate-200 bg-white"
                          >
                            <option value="">Choose slot</option>
                            {timeBlocks.map(block => (
                              <option key={block} value={block}>{block}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </div>
          </section>

        </div>

        {/* Persistent Side Assistant Copilot Chat box */}
        {showChatPanel && (
          <aside className="lg:col-span-1 bg-white rounded-3xl border border-stone-200 shadow-lg flex flex-col h-[calc(100vh-130px)] sticky top-[95px]" id="chat-sidebar-column">
            
            {/* Header info bar */}
            <div className="p-4 border-b border-stone-200 flex items-center justify-between bg-stone-50 rounded-t-2xl">
              <div className="flex items-center space-x-2">
                <div className="p-1 rounded-xl bg-primary/10 text-primary">
                  <Bot className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-800">AI Productivity Coach</h3>
                  <span className="text-[9px] leading-3 text-primary font-extrabold uppercase tracking-widest block">Powered by Gemini</span>
                </div>
              </div>
              <button 
                onClick={() => setShowChatPanel(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
                id="close-chat-btn"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Chat message elements */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3" id="assistant-chat-stream">
            {chatMessages.length === 0 && (
              <div className="text-center py-10">
                 <div className="w-14 h-14 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto mb-4">
                   <Bot className="h-7 w-7 text-primary" />
                 </div>

                     <h4 className="font-semibold text-stone-800">
                      Your AI Productivity Coach
                     </h4>

                      <p className="text-sm text-stone-500 mt-2">
                      Ask me what to work on, reschedule tasks, estimate effort, or organize your day.
                      </p>
               </div>
             )}
              {chatMessages.map(msg => {
                const isAssistant = msg.sender === 'assistant';
                return (
                  <div 
                    key={msg.id} 
                    className={`flex ${isAssistant ? 'justify-start' : 'justify-end'}`}
                  >
                    <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed transition-all ${
                      isAssistant 
                        ? 'bg-stone-100 border border-stone-200 text-slate-800 rounded-bl-none' 
                        : 'bg-primary text-white rounded-br-none font-medium'
                    }`}>
                      <p>{msg.text}</p>
                      <span className={`text-[8px] mt-1 block text-right font-mono ${isAssistant ? 'text-slate-400' : 'text-white/70'}`}>
                        {msg.timestamp}
                      </span>
                    </div>
                  </div>
                );
              })}

              {assistantLoading && (
                <div className="flex justify-start">
                  <div className="bg-stone-100 border border-stone-200 text-slate-400 rounded-2xl rounded-bl-none px-3 py-2 text-xs flex items-center space-x-1">
                    <RefreshCw className="h-3 w-3 animate-spin text-primary" />
                    <span>Thinking through your schedule...</span>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Support inputs form */}
            <form onSubmit={handleSendChatMessage} className="p-3 border-t border-stone-200" id="chat-input-form">
              <div className="flex space-x-1.5">
                <input
                  type="text"
                  value={userInput}
                  onChange={(e) => setUserInput(e.target.value)}
                  placeholder="Ask about your tasks, schedule, or deadlines..."
                  className="flex-1 px-3 py-2 bg-stone-50 border border-stone-200 text-slate-800 text-xs rounded-lg focus:outline-hidden focus:bg-white focus:ring-1 focus:ring-primary"
                  disabled={assistantLoading}
                  id="assistant-chat-input"
                />
                <button
                  type="submit"
                  disabled={assistantLoading || !userInput.trim()}
                  className="p-2 bg-primary hover:bg-primary-dark text-white rounded-xl transition-all flex items-center justify-center disabled:opacity-50"
                  id="send-chat-btn"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </form>
          </aside>
        )}

      </div>
    </div>
  );
}
