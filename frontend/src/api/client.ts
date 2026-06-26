const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

const TOKEN_KEY = 'session_token';

function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string>),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  if (response.status === 401) {
    clearToken();
    window.location.href = '/login';
    throw new Error('Unauthorized');
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({
      error: { message: 'An unexpected error occurred' },
    }));
    throw error;
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}

// Types
export interface Session {
  token: string;
  userId: string;
}

export interface FoodItem {
  name: string;
  calories: number;
  protein: number;
  carbohydrates: number;
  fat: number;
  dataSource: 'usda_verified' | 'ai_estimated';
}

export interface ParsedMeal {
  items: FoodItem[];
}

export interface MealEntry {
  id: string;
  userId: string;
  items: FoodItem[];
  timestamp: string;
  createdAt: string;
}

export interface MealEntryUpdate {
  items: FoodItem[];
  timestamp?: string;
}

export interface DailyGoal {
  calories: number;
  protein: number;
  carbohydrates: number;
  fat: number;
}

export interface GoalProgress {
  caloriesPercent: number;
  proteinPercent: number;
  carbohydratesPercent: number;
  fatPercent: number;
}

export interface DailySummary {
  date: string;
  totalCalories: number;
  totalProtein: number;
  totalCarbohydrates: number;
  totalFat: number;
  goal: DailyGoal | null;
  goalProgress: GoalProgress | null;
}

export interface DailyCalorie {
  date: string;
  totalCalories: number;
}

// API Client
export const apiClient = {
  // Authentication
  async login(email: string, password: string): Promise<Session> {
    const session = await request<Session>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setToken(session.token);
    return session;
  },

  async register(email: string, password: string): Promise<void> {
    await request<void>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  async logout(): Promise<void> {
    await request<void>('/api/auth/logout', {
      method: 'POST',
    });
    clearToken();
  },

  // Meals
  async parseMeal(description: string): Promise<ParsedMeal> {
    return request<ParsedMeal>('/api/meals/parse', {
      method: 'POST',
      body: JSON.stringify({ description }),
    });
  },

  async saveMeal(meal: { items: FoodItem[]; timestamp: string }): Promise<MealEntry> {
    return request<MealEntry>('/api/meals', {
      method: 'POST',
      body: JSON.stringify(meal),
    });
  },

  async getMealHistory(startDate: string, endDate: string): Promise<MealEntry[]> {
    return request<MealEntry[]>(`/api/meals?start=${encodeURIComponent(startDate)}&end=${encodeURIComponent(endDate)}`);
  },

  async updateMeal(id: string, meal: MealEntryUpdate): Promise<MealEntry> {
    return request<MealEntry>(`/api/meals/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(meal),
    });
  },

  async deleteMeal(id: string): Promise<void> {
    return request<void>(`/api/meals/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  // Goals
  async getGoal(): Promise<DailyGoal | null> {
    return request<DailyGoal | null>('/api/goals');
  },

  async setGoal(goal: DailyGoal): Promise<DailyGoal> {
    return request<DailyGoal>('/api/goals', {
      method: 'PUT',
      body: JSON.stringify(goal),
    });
  },

  // Dashboard
  async getDailySummary(date: string, timezone: string): Promise<DailySummary> {
    return request<DailySummary>(`/api/dashboard/summary?date=${encodeURIComponent(date)}&tz=${encodeURIComponent(timezone)}`);
  },

  async getCalorieHistory(days: number, timezone: string): Promise<DailyCalorie[]> {
    return request<DailyCalorie[]>(`/api/dashboard/history?days=${encodeURIComponent(days)}&tz=${encodeURIComponent(timezone)}`);
  },

  // Utility
  getToken,
  setToken,
  clearToken,

  // Custom Foods
  async saveCustomFood(food: { name: string; calories: number; protein: number; carbohydrates: number; fat: number }): Promise<void> {
    await request<unknown>('/api/custom-foods', {
      method: 'POST',
      body: JSON.stringify(food),
    });
  },
};

export default apiClient;
