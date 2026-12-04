import React from "react";
import { createRoot } from "react-dom/client";
import OverviewDashboard from "../src/views/OverviewDashboard";
import "../src/styles.css";

const noop = () => {};

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <OverviewDashboard
      canViewUsage={false}
      data={{
        usageItems: [],
        usageTotal: 0,
        processingTodos: [],
        processingTodoTotal: 0,
        recentKnowledge: [],
        knowledgeTotal: 0,
        unpublishedKnowledgeTotal: 0,
        recentEnglishMaterials: [],
        englishMaterialTotal: 0,
      }}
      isLoading={false}
      isRefreshing={false}
      lastUpdatedAt="2026-12-04T08:00:00Z"
      loadError={null}
      sectionErrors={{ usage: null, todos: null, knowledge: null, english: null }}
      onOpenEnglishMaterial={noop}
      onOpenKnowledge={noop}
      onOpenTodo={noop}
      onOpenView={noop}
      onRefresh={noop}
      englishLimit={3}
      onEnglishLimitChange={noop}
      searchQuery=""
      searchMode="keyword"
      searchGroups={[]}
      searchCategories={[]}
      selectedSearchCategories={[]}
      isSearchLoading={false}
      searchError={null}
      semanticSearchEnabled={false}
      semanticSearchMessage="BGE_BASE 向量模型尚未配置，请先执行数据库模型导入脚本后再使用近似检索或向量刷新。"
      onSearchQueryChange={noop}
      onSearchModeChange={noop}
      onSearchCategoryToggle={noop}
      onSetSearchCategories={noop}
      onOpenSearchResult={noop}
    />
  </React.StrictMode>,
);
