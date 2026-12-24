"use client";
// import AuthenticationRequired from "@/components/admin/AuthRequired";
import Sidebar from "@/components/admin/SideBar";
import { Menu, X } from "lucide-react";
import React, { useState, Suspense } from "react";

const layout = ({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) => {
  

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  
  const [activeTab, setActiveTab] = useState("dashboard");

  return (
    <div className="h-dvh flex flex-col bg-gray-50 print:h-auto">
      {/* // Mobile header */}
      <div className="lg:hidden print:hidden bg-white shadow-sm border-b px-4 py-3 flex items-center justify-between">
        <h1 className="text-lg font-bold bg-gradient-to-r from-yellow-400 via-orange-500 to-red-500 bg-clip-text text-transparent">
          LUNA ADMIN
        </h1>
        <button
          aria-label="Toggle navigation" aria-expanded={isSidebarOpen}
          onClick={() => setIsSidebarOpen(!isSidebarOpen)}
          className="p-2 rounded-lg hover:bg-gray-100"
        >
          {isSidebarOpen ? (
            <X className="w-5 h-5" />
          ) : (
            <Menu className="w-5 h-5" />
          )}
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <Suspense fallback={null}>
          <Sidebar
            isSidebarOpen={isSidebarOpen}
            onCloseSidebar={() => setIsSidebarOpen(false)}
            activeTab={activeTab}
            setActiveTab={setActiveTab}
          />
        </Suspense>

        {/* Main content */}
        <div className="flex-1 min-w-0 overflow-y-auto print:overflow-visible">

          <div className="relative px-4 py-6 sm:px-8 lg:py-10">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
};

export default layout;

