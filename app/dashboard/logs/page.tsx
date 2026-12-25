// app/dashboard/logs/page.tsx
"use client";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import React, { useCallback, Suspense } from "react";
import LogsTable from "@/components/admin/LogsTable";
import { useLogs } from "@/hooks/useLogs";

interface FilterParams {
  searchTerm?: string;
  status?: string;
  filterSeverity?: string;
  filterAction?: string;
  dateFrom?: string;
  dateTo?: string;
}

const LogsPage = () => {
  const query = useSearchParams();
  const account = query.get("account") || undefined;
  const failed = query.get("failed") === "true";
  const { 
    logs, 
    loading, 
    pagination, 
    error,
    refetch,
    updateFilters,
    changePage,
    changePageSize
  } = useLogs({ account, status: failed ? "failed" : undefined, filterAction: failed ? "login" : "all" });

  const stats = {
    totalLogs: pagination?.total || 0,
    criticalLogs: pagination?.critical || 0,
    recentLogs: pagination?.recent || 0,
  };

  const handleFiltersChange = useCallback((filters: FilterParams) => {
    updateFilters(filters);
  }, [updateFilters]);

  const handlePageChange = useCallback((page: number) => {
    changePage(page);
  }, [changePage]);

  const handlePageSizeChange = useCallback((limit: number) => {
    changePageSize(limit);
  }, [changePageSize]);

  const handleRetry = useCallback(() => {
    refetch();
  }, [refetch]);

  return (
    <div className="min-h-screen bg-gray-50 p-4 lg:p-6">
      <div className="max-w-7xl mx-auto">
         <div className="p-4 lg:p-6 bg-white rounded-xl shadow-sm mb-5  border-gray-200">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold">Activity Logs</h3>
            <p className="text-sm text-gray-600 mt-1">
              {account ? "Actions by or affecting this account" : "System activity and audit trail"}
            </p>
            {account && <Link className="text-sm text-orange-700" href="/dashboard/logs">Show all accounts</Link>}
          </div>
          <div className="flex items-center gap-4 text-sm text-gray-600">
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 bg-red-500 rounded-full"></div>
              <span>Critical: {stats.criticalLogs}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 bg-blue-500 rounded-full"></div>
              <span>Total: {stats.totalLogs}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-3 h-3 bg-green-500 rounded-full"></div>
              <span>Last 7 days: {stats.recentLogs}</span>
            </div>
          </div>
        </div>
      </div>

        {/* Main Logs Table */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <LogsTable initialFailed={failed}
            logs={logs || []}
            pagination={pagination}
            loading={loading}
            error={error}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
            onFiltersChange={handleFiltersChange}
            onRetry={handleRetry}
          />
        </div>
      </div>
    </div>
  );
};

export default function Logs() {
  return <Suspense fallback={<p>Opening activity logs…</p>}><LogsPage/></Suspense>;
}