// @/hooks/useLogs.ts 
import { useState, useEffect, useCallback, useRef } from 'react';
import { logsApi } from '@/lib/api';
import { LogResponse } from '@/lib/types';
import { Pagination } from '@/components/admin/LogsTable';

interface FilterParams {
  searchTerm?: string;
  status?: string;
  filterSeverity?: string;
  filterAction?: string;
  dateFrom?: string;
  dateTo?: string;
}

interface LogsParams {
  account?: string;
  status?: string;
  page?: number;
  limit?: number;
  searchTerm?: string;
  filterSeverity?: string;
  filterAction?: string;
  dateFrom?: string;
  dateTo?: string;
  role?: import("@/lib/types").User["role"];
}

export function useLogs(initialParams?: LogsParams) {
  const [logs, setLogs] = useState<LogResponse[] | null>(null);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: 20,
    total: 0,
    pages: 0,
    hasNext: false,
    hasPrev: false
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  // Current filters and pagination state
  const [currentParams, setCurrentParams] = useState<LogsParams>({
    page: 1,
    limit: 20,
    searchTerm: '',
    filterSeverity: 'all',
    filterAction: 'all',
    dateFrom: '',
    dateTo: '',
    ...initialParams
  });

  // Use ref to track if initial load has happened
  const requestId = useRef(0);

  // Remove currentParams from dependency array and use the params argument instead
  const getUserLogs = useCallback(async (params: LogsParams) => {
    const id = ++requestId.current;
    try {
      setLoading(true);
      setError(null);
      
      // Build query parameters, excluding 'all' values and empty strings
      const queryParams: Record<string, any> = {
        page: params.page || 1,
        limit: params.limit || 20,
      };
      
      if (params.account) queryParams.account = params.account;
      if (params.status && params.status !== "all") queryParams.status = params.status;
      if (params.searchTerm && params.searchTerm.trim()) {
        queryParams.search = params.searchTerm.trim();
      }
      
      if (params.filterSeverity && params.filterSeverity !== 'all') {
        queryParams.severity = params.filterSeverity;
      }
      
      if (params.filterAction && params.filterAction !== 'all') {
        queryParams.action = params.filterAction;
      }
      
      if (params.dateFrom) {
        queryParams.dateFrom = params.dateFrom;
      }
      
      if (params.dateTo) {
        queryParams.dateTo = params.dateTo;
      }
      
      if (params.role) {
        queryParams.role = params.role;
      }

      const data = await logsApi.getLogs(queryParams);
      
      if (id !== requestId.current) return;
      if (!data?.success) throw new Error("Unable to load audit records. Check your filters.");
      setLogs(data?.logs || []);
      setPagination(data?.pagination || {
        page: 1,
        limit: 20,
        total: 0,
        pages: 0,
        hasNext: false,
        hasPrev: false
      });
      
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err instanceof Error ? err.message : 'Failed to fetch logs');
      setLogs([]);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []); // Empty dependency array since we're using params argument

  // Update filters and fetch new data
  const updateFilters = useCallback((filters: FilterParams) => {
    setCurrentParams(previous => ({ ...previous, ...filters, page: 1 }));
  }, []);

  const changePage = useCallback((page: number) => {
    setCurrentParams(previous => ({ ...previous, page: Math.max(1, Math.min(page, pagination.pages)) }));
  }, [pagination.pages]);

  const changePageSize = useCallback((limit: number) => {
    setCurrentParams(previous => ({ ...previous, limit, page: 1 }));
  }, []);

  // Refetch current data (for retry functionality)
  const refetch = useCallback(() => {
    getUserLogs(currentParams);
  }, [getUserLogs, currentParams]);

  useEffect(() => { void getUserLogs(currentParams); }, [getUserLogs, currentParams]);

  return {
    logs,
    loading,
    error,
    pagination,
    refetch,
    updateFilters,
    changePage,
    changePageSize,
    currentParams // Export current params if needed for debugging
  };
}
