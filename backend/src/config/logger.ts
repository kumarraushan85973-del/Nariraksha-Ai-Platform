export type LogLevel = 'info' | 'warn' | 'error';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  category: string;
  message: string;
  metadata?: Record<string, unknown>;
}

const recentLogs: LogEntry[] = [];
const MAX_IN_MEMORY_LOGS = 200;

function writeLog(level: LogLevel, category: string, message: string, metadata?: Record<string, unknown>) {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    category,
    message,
    metadata,
  };

  recentLogs.unshift(entry);
  if (recentLogs.length > MAX_IN_MEMORY_LOGS) {
    recentLogs.pop();
  }

  if (process.env.NODE_ENV !== 'test') {
    const serialized = JSON.stringify(entry);
    if (level === 'error') {
      console.error(serialized);
    } else if (level === 'warn') {
      console.warn(serialized);
    } else {
      console.log(serialized);
    }
  }
}

export const logger = {
  info: (category: string, message: string, metadata?: Record<string, unknown>) =>
    writeLog('info', category, message, metadata),
  warn: (category: string, message: string, metadata?: Record<string, unknown>) =>
    writeLog('warn', category, message, metadata),
  error: (category: string, message: string, metadata?: Record<string, unknown>) =>
    writeLog('error', category, message, metadata),
  getRecent: (limit = 50) => recentLogs.slice(0, limit),
};
