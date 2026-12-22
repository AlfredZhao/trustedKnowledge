import { useEffect, useState, type ReactNode } from "react";
import { BookOpenCheck, ChartLine, Check, ChevronRight, ClipboardCheck, Clock3, FileText, Info, Monitor, RefreshCw, Search, Server, ShieldCheck, TimerReset, TriangleAlert, X } from "lucide-react";

import { fetchSystemInfo } from "../api/system";
import { frontendBuildInfo } from "../buildInfo";
import { MetricTile, LoadingStack } from "../components/AppShellPrimitives";
import type { AppView, EnglishMaterialItem, KnowledgeItem, LlmUsageSample, SystemInfo, TodoItem } from "../types";
import { clampPercent, formatAmount, formatDate, formatDateTime } from "../utils/appUtils";

type OverviewData = {
  usageItems: LlmUsageSample[];
  usageTotal: number;
  processingTodos: TodoItem[];
  processingTodoTotal: number;
  recentKnowledge: KnowledgeItem[];
  knowledgeTotal: number;
  unpublishedKnowledgeTotal: number;
  recentEnglishMaterials: EnglishMaterialItem[];
  englishMaterialTotal: number;
};

type OverviewSectionErrors = {
  usage: string | null;
  todos: string | null;
  knowledge: string | null;
  english: string | null;
};

export type OverviewSearchResult = {
  id: string | number;
  title: string;
  summary: string | null;
  similarity?: number | null;
};

export type OverviewSearchGroup = {
  view: AppView;
  label: string;
  total: number;
  items: OverviewSearchResult[];
};

export type OverviewSearchCategory = {
  view: AppView;
  label: string;
};

const statusStyles: Record<KnowledgeItem["blog_status"], string> = {
  未发布: "border-slate-500/30 bg-slate-400/10 text-slate-200",
  已发布: "border-mint-300/30 bg-mint-300/10 text-mint-300",
  跳过: "border-amberline/30 bg-amberline/10 text-amberline",
};

const todoStatusStyles: Record<TodoItem["todo_status"], string> = {
  待处理: "border-slate-500/30 bg-slate-400/10 text-slate-200",
  处理中: "border-sky-400/30 bg-sky-400/10 text-sky-200",
  已完成: "border-mint-300/30 bg-mint-300/10 text-mint-300",
};

export default function OverviewDashboard({
  canViewUsage,
  data,
  isLoading,
  isRefreshing,
  lastUpdatedAt,
  loadError,
  sectionErrors,
  onOpenEnglishMaterial,
  onOpenKnowledge,
  onOpenTodo,
  onOpenView,
  onRefresh,
  englishLimit,
  onEnglishLimitChange,
  searchQuery,
  searchMode,
  searchGroups,
  searchCategories,
  selectedSearchCategories,
  isSearchLoading,
  searchError,
  semanticSearchEnabled,
  semanticSearchMessage,
  onSearchQueryChange,
  onSearchModeChange,
  onSearchCategoryToggle,
  onSetSearchCategories,
  onOpenSearchResult,
}: {
  canViewUsage: boolean;
  data: OverviewData;
  isLoading: boolean;
  isRefreshing: boolean;
  lastUpdatedAt: string | null;
  loadError: string | null;
  sectionErrors: OverviewSectionErrors;
  onOpenEnglishMaterial: (item: EnglishMaterialItem) => void;
  onOpenKnowledge: (item: KnowledgeItem) => void;
  onOpenTodo: (item: TodoItem) => void;
  onOpenView: (view: AppView) => void;
  onRefresh: () => void;
  englishLimit: number;
  onEnglishLimitChange: (limit: number) => void;
  searchQuery: string;
  searchMode: "keyword" | "semantic";
  searchGroups: OverviewSearchGroup[];
  searchCategories: OverviewSearchCategory[];
  selectedSearchCategories: AppView[];
  isSearchLoading: boolean;
  searchError: string | null;
  semanticSearchEnabled: boolean;
  semanticSearchMessage: string | null;
  onSearchQueryChange: (query: string) => void;
  onSearchModeChange: (mode: "keyword" | "semantic") => void;
  onSearchCategoryToggle: (view: AppView) => void;
  onSetSearchCategories: (selectAll: boolean) => void;
  onOpenSearchResult: (view: AppView) => void;
}) {
  const [isSystemInfoOpen, setIsSystemInfoOpen] = useState(false);
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [systemInfoError, setSystemInfoError] = useState<string | null>(null);
  const [isSystemInfoLoading, setIsSystemInfoLoading] = useState(false);
  const latestUsage = canViewUsage && data.usageItems.length > 0 ? data.usageItems[data.usageItems.length - 1] : null;
  const remainingPercent = latestUsage ? clampPercent((latestUsage.remaining_budget / latestUsage.total_budget) * 100) : 0;
  const recentEnglish = data.recentEnglishMaterials;
  const hasOverviewData =
    latestUsage ||
    data.processingTodos.length > 0 ||
    data.recentKnowledge.length > 0 ||
    data.processingTodoTotal > 0 ||
    recentEnglish.length > 0 ||
    data.knowledgeTotal > 0 ||
    data.englishMaterialTotal > 0;

  useEffect(() => {
    if (!isSystemInfoOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsSystemInfoOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isSystemInfoOpen]);

  const openSystemInfo = async () => {
    setIsSystemInfoOpen(true);
    setIsSystemInfoLoading(true);
    setSystemInfo(null);
    setSystemInfoError(null);
    try {
      setSystemInfo(await fetchSystemInfo());
    } catch (error) {
      setSystemInfoError(error instanceof Error ? error.message : "无法读取后端系统信息");
    } finally {
      setIsSystemInfoLoading(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex-1 px-4 pb-4 pt-2">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <section className="min-w-0 rounded-lg border border-white/10 bg-ink-900/72 p-4 shadow-soft-glow backdrop-blur-xl">
            <LoadingStack />
          </section>
          <aside className="min-w-0 rounded-lg border border-white/10 bg-ink-900/64 p-4 backdrop-blur-xl">
            <LoadingStack />
          </aside>
        </div>
      </div>
    );
  }

  if (loadError && !hasOverviewData) {
    return (
      <div className="flex-1 px-4 pb-4 pt-2">
        <section className="rounded-lg border border-amberline/25 bg-amberline/10 p-4">
          <div className="mb-2 flex items-center gap-2 text-sm font-medium text-amberline">
            <TriangleAlert size={16} />
            总览读取失败
          </div>
          <p className="text-sm leading-6 text-amber-100/80">{loadError}</p>
          <button
            className="mt-4 flex h-9 items-center gap-2 rounded-lg border border-amberline/30 bg-amberline/10 px-3 text-sm text-amber-100 transition hover:bg-amberline/15 disabled:cursor-not-allowed disabled:opacity-60"
            type="button"
            disabled={isRefreshing}
            onClick={onRefresh}
          >
            <RefreshCw className={isRefreshing ? "animate-spin" : ""} size={15} />
            {isRefreshing ? "重试中" : "重试"}
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="flex-1 px-4 pb-4 pt-2">
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex items-center gap-2 text-sm text-mint-300">
            <ChartLine size={17} />
            Overview
          </div>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                <h2 className="text-xl font-semibold text-slate-50">关键状态</h2>
                <span className="text-xs text-slate-500">
                  {isRefreshing ? "正在读取最新数据" : lastUpdatedAt ? `最后更新 ${formatDateTime(lastUpdatedAt)}` : "尚未完成在线更新"}
                </span>
              </div>
            </div>
            {canViewUsage ? (
              <div className="lg:hidden">
                <LlmBatteryIndicator remainingPercent={remainingPercent} hasUsage={Boolean(latestUsage)} onClick={() => onOpenView("usage")} />
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center justify-end gap-2 lg:w-auto">
          {canViewUsage ? (
            <div className="hidden lg:block">
              <LlmBatteryIndicator remainingPercent={remainingPercent} hasUsage={Boolean(latestUsage)} onClick={() => onOpenView("usage")} />
            </div>
          ) : null}
          <button
            className="flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.035] px-3 text-sm text-slate-300 transition hover:border-mint-300/30 hover:bg-white/[0.055] hover:text-mint-300 sm:flex-none"
            type="button"
            aria-haspopup="dialog"
            onClick={openSystemInfo}
          >
            <Info size={16} />
            <span className="truncate">{formatVersionLabel(frontendBuildInfo.version)}</span>
          </button>
          <button
            className="flex h-10 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/[0.035] px-3 text-sm text-slate-300 transition hover:border-mint-300/30 hover:bg-white/[0.055] hover:text-mint-300 disabled:cursor-not-allowed disabled:opacity-60 sm:flex-none"
            type="button"
            disabled={isRefreshing}
            onClick={onRefresh}
          >
            <RefreshCw className={isRefreshing ? "animate-spin" : ""} size={16} />
            {isRefreshing ? "刷新中" : "刷新总览"}
          </button>
        </div>
      </div>

      {loadError ? <div className="mb-4 rounded-lg border border-amberline/25 bg-amberline/10 p-3 text-sm text-amber-100/80">{loadError}</div> : null}

      <section className="mb-4 rounded-lg border border-white/10 bg-ink-900/64 p-4 backdrop-blur-xl">
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm font-medium text-mint-300">
            <Search size={17} />
            <span>全局内容搜索</span>
          </div>
          <div className="flex rounded-lg border border-white/10 bg-white/[0.025] p-0.5 text-xs">
            <button
              className={`rounded-md px-2.5 py-1.5 transition ${searchMode === "keyword" ? "bg-mint-300/15 text-mint-200" : "text-slate-500 hover:text-slate-300"}`}
              type="button"
              onClick={() => onSearchModeChange("keyword")}
            >
              关键字
            </button>
            <button
              className={`rounded-md px-2.5 py-1.5 transition disabled:cursor-not-allowed disabled:opacity-40 ${searchMode === "semantic" ? "bg-mint-300/15 text-mint-200" : "text-slate-500 hover:text-slate-300"}`}
              type="button"
              onClick={() => onSearchModeChange("semantic")}
              disabled={!semanticSearchEnabled}
              title={!semanticSearchEnabled ? semanticSearchMessage ?? "请先配置 BGE_BASE" : undefined}
            >
              近似检索
            </button>
          </div>
        </div>
        {!semanticSearchEnabled && semanticSearchMessage ? <p className="mb-3 rounded-md border border-amberline/20 bg-amberline/8 px-3 py-2 text-xs leading-5 text-amberline">{semanticSearchMessage}</p> : null}
        <p className="mb-3 text-xs leading-5 text-slate-500">
          {searchMode === "keyword"
            ? "仅搜索所选分类中的可访问内容，不沿用各模块的状态、日期或分类筛选。"
            : "仅搜索所选分类中向量已就绪的相近内容，可减少不需要的向量查询。"}
        </p>
        <fieldset className="mb-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <legend className="text-xs font-medium text-slate-400">限定分类</legend>
            <div className="flex items-center gap-2 text-xs">
              <button
                className="text-slate-400 transition hover:text-mint-300 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={selectedSearchCategories.length === searchCategories.length}
                type="button"
                onClick={() => onSetSearchCategories(true)}
              >
                全选
              </button>
              <span className="text-white/15">/</span>
              <button
                className="text-slate-400 transition hover:text-mint-300 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={selectedSearchCategories.length === 0}
                type="button"
                onClick={() => onSetSearchCategories(false)}
              >
                取消全选
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {searchCategories.map((category) => {
              const isSelected = selectedSearchCategories.includes(category.view);
              return (
                <label
                  key={category.view}
                  className={`group inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition ${
                    isSelected
                      ? "border-mint-300/35 bg-mint-300/10 text-mint-200"
                      : "border-white/10 bg-white/[0.025] text-slate-500 hover:border-white/20 hover:text-slate-300"
                  }`}
                >
                  <input
                    className="sr-only"
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => onSearchCategoryToggle(category.view)}
                  />
                  <span className={`grid h-3.5 w-3.5 place-items-center rounded border ${isSelected ? "border-mint-300 bg-mint-300 text-ink-950" : "border-slate-500/70"}`} aria-hidden="true">
                    {isSelected ? <Check size={11} strokeWidth={3} /> : null}
                  </span>
                  {category.label}
                </label>
              );
            })}
          </div>
          <div className="mt-2 text-xs text-slate-500">已选 {selectedSearchCategories.length} 个分类；仅对已选分类发起查询。</div>
        </fieldset>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={17} />
          <input
            className="h-10 w-full rounded-lg border border-white/10 bg-white/[0.035] py-2 pl-10 pr-10 text-sm text-slate-100 outline-none transition placeholder:text-slate-600 hover:border-mint-300/30 focus:border-mint-300/50"
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.target.value)}
            placeholder={searchMode === "keyword" ? "输入关键词，跨模块定位内容" : "描述想找的内容，匹配相近语义"}
            aria-label="全局内容搜索"
          />
          {searchQuery ? (
            <button
              className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded text-slate-400 transition hover:bg-white/[0.07] hover:text-slate-100"
              type="button"
              onClick={() => onSearchQueryChange("")}
              aria-label="清空全局搜索"
              title="清空"
            >
              <X size={16} />
            </button>
          ) : null}
        </div>

        {searchQuery.trim() ? (
          <div className="mt-3">
            {isSearchLoading ? <div className="text-sm text-slate-400">正在{searchMode === "keyword" ? "搜索已选分类" : "进行近似检索"}…</div> : null}
            {searchError ? <OverviewInlineError message={`部分模块搜索失败：${searchError}`} /> : null}
            {!isSearchLoading && selectedSearchCategories.length === 0 ? <div className="py-3 text-sm text-slate-500">请至少选择一个分类后再搜索。</div> : null}
            {!isSearchLoading && selectedSearchCategories.length > 0 && searchGroups.length === 0 ? <div className="py-3 text-sm text-slate-500">未找到匹配内容。</div> : null}
            {searchGroups.length > 0 ? (
              <div className="space-y-3">
                {searchGroups.map((group) => (
                  <div key={group.view} className="rounded-lg border border-white/10 bg-white/[0.025] p-3">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <span className="text-xs font-medium text-mint-200">{group.label} · {formatAmount(group.total)} 条匹配</span>
                      <button
                        className="flex shrink-0 items-center gap-1 text-xs text-slate-400 transition hover:text-mint-300"
                        type="button"
                        onClick={() => onOpenSearchResult(group.view)}
                      >
                        查看全部
                        <ChevronRight size={14} />
                      </button>
                    </div>
                    <div className="space-y-1">
                      {group.items.map((item) => (
                        <button
                          key={`${group.view}-${item.id}`}
                          className="block w-full rounded-md px-2 py-2 text-left transition hover:bg-white/[0.055]"
                          type="button"
                          onClick={() => onOpenSearchResult(group.view)}
                        >
                          <div className="truncate text-sm text-slate-200">{item.title}</div>
                          {item.summary ? <div className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">{item.summary}</div> : null}
                          {searchMode === "semantic" && typeof item.similarity === "number" ? (
                            <div className="mt-1 text-xs text-mint-300/80">相似度 {Math.round(item.similarity * 100)}%</div>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <div className="mb-4 grid grid-cols-2 gap-4">
        <MetricTile
          icon={<ClipboardCheck size={17} />}
          label="处理中 Todo"
          value={formatAmount(data.processingTodoTotal)}
          detail={data.processingTodos.length > 0 ? `列表显示最近 ${formatAmount(data.processingTodos.length)} 条` : "暂无处理中"}
        />
        <MetricTile
          icon={<BookOpenCheck size={17} />}
          label="未发布知识"
          value={formatAmount(data.unpublishedKnowledgeTotal)}
          detail={data.recentKnowledge.length > 0 ? `列表显示最近 ${formatAmount(data.recentKnowledge.length)} 条` : "暂无未发布"}
        />
      </div>

      {canViewUsage && sectionErrors.usage ? <OverviewInlineError message={`LLM 用量读取失败：${sectionErrors.usage}`} /> : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <section className="min-w-0 rounded-lg border border-white/10 bg-ink-900/64 p-4 backdrop-blur-xl">
          <OverviewSectionHeader icon={<ClipboardCheck size={17} />} title="处理中 Todo" actionLabel="查看待办" onAction={() => onOpenView("todos")} />
          {sectionErrors.todos ? <OverviewInlineError message={`处理中 Todo 读取失败：${sectionErrors.todos}`} /> : null}
          {data.processingTodos.length > 0 ? (
            <div className="space-y-3">
              {data.processingTodos.map((item) => (
                <button
                  key={item.id}
                  className="block w-full rounded-lg border border-white/10 bg-white/[0.028] p-3 text-left transition hover:border-mint-300/25 hover:bg-white/[0.045]"
                  type="button"
                  onClick={() => onOpenTodo(item)}
                >
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <div className="line-clamp-2 text-sm font-medium leading-6 text-slate-100">{item.title}</div>
                    <span className={`shrink-0 rounded border px-2 py-1 text-xs ${todoStatusStyles[item.todo_status]}`}>{item.todo_status}</span>
                  </div>
                  <div className="line-clamp-2 text-sm leading-6 text-slate-500">{item.content}</div>
                  <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-500">
                    {item.topic_tag ? <span>#{item.topic_tag}</span> : null}
                    <span>{formatDate(item.updated_at ?? item.created_at)}</span>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <OverviewEmpty icon={<ClipboardCheck size={28} />} title="暂无处理中 Todo" />
          )}
        </section>

        <aside className="min-w-0 rounded-lg border border-white/10 bg-ink-900/64 p-4 backdrop-blur-xl">
          <OverviewSectionHeader icon={<ShieldCheck size={17} />} title="可信知识" actionLabel="进入知识库" onAction={() => onOpenView("workbench")} />
          {sectionErrors.knowledge ? <OverviewInlineError message={`可信知识读取失败：${sectionErrors.knowledge}`} /> : null}
          {data.recentKnowledge.length > 0 ? (
            <div className="space-y-3">
              {data.recentKnowledge.map((item) => (
                <button
                  key={item.id}
                  className="block w-full rounded-lg border border-white/10 bg-white/[0.028] p-3 text-left transition hover:border-mint-300/25 hover:bg-white/[0.045]"
                  type="button"
                  onClick={() => onOpenKnowledge(item)}
                >
                  <div className="mb-2 flex items-start justify-between gap-3">
                    <div className="line-clamp-2 text-sm font-medium leading-6 text-slate-100">{item.question}</div>
                    <span className={`shrink-0 rounded border px-2 py-1 text-xs ${statusStyles[item.blog_status]}`}>{item.blog_status}</span>
                  </div>
                  <div className="line-clamp-2 text-sm leading-6 text-slate-500">{item.answer}</div>
                  <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-500">
                    {item.topic_tag ? <span>#{item.topic_tag}</span> : null}
                    <span>{formatDate(item.created_date)}</span>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <OverviewEmpty icon={<ShieldCheck size={28} />} title="暂无可信知识" />
          )}
        </aside>
      </div>

      <section className="mt-4 rounded-lg border border-white/10 bg-ink-900/64 p-4 backdrop-blur-xl">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-sm font-medium text-mint-300">
            <BookOpenCheck size={17} />
            <span>最近 English</span>
          </div>
          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <label className="flex items-center gap-2 text-xs text-slate-400">
              显示
              <select
                className="h-9 rounded-lg border border-white/10 bg-white/[0.035] px-2 text-xs text-slate-200 outline-none transition hover:border-mint-300/30 focus:border-mint-300/50"
                value={englishLimit}
                onChange={(event) => onEnglishLimitChange(Number(event.target.value))}
              >
                {[1, 3, 5, 8].map((limit) => (
                  <option key={limit} value={limit} className="bg-ink-900">
                    最近 {limit} 条
                  </option>
                ))}
              </select>
            </label>
            <button
              className="shrink-0 rounded-lg border border-white/10 bg-white/[0.035] px-3 py-2 text-xs text-slate-300 transition hover:border-mint-300/30 hover:bg-white/[0.055] hover:text-mint-300"
              type="button"
              onClick={() => onOpenView("englishMaterials")}
            >
              查看素材
            </button>
          </div>
        </div>
        {sectionErrors.english ? <OverviewInlineError message={`English 素材读取失败：${sectionErrors.english}`} /> : null}
        {recentEnglish.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {recentEnglish.map((item) => (
              <button
                key={item.id}
                className="block min-w-0 rounded-lg border border-mint-300/20 bg-mint-300/8 p-4 text-left transition hover:border-mint-300/35 hover:bg-mint-300/10"
                type="button"
                onClick={() => onOpenEnglishMaterial(item)}
              >
                <div className="mb-3 flex items-center justify-between gap-3">
                  <span className="rounded border border-white/10 bg-white/[0.05] px-2 py-1 text-xs text-mint-100">{item.category ?? "未分类"}</span>
                  <span className="text-xs text-mint-100/70">{item.flag === 1 ? "已发表" : "草稿箱"}</span>
                </div>
                <div className="mb-2 line-clamp-2 text-base font-semibold leading-6 text-slate-50">{item.title || item.base_expression || "未命名素材"}</div>
                <div className="line-clamp-3 text-sm leading-6 text-mint-100/80">{item.professional_sentence || item.base_expression || "暂无英文内容"}</div>
                <div className="mt-3 line-clamp-2 text-sm leading-6 text-slate-400">{item.chinese_translation || "暂无中文翻译"}</div>
              </button>
            ))}
          </div>
        ) : (
          <OverviewEmpty icon={<FileText size={28} />} title="暂无 English 素材" />
        )}
      </section>

      {isSystemInfoOpen ? (
        <SystemInfoDialog
          backendInfo={systemInfo}
          error={systemInfoError}
          isLoading={isSystemInfoLoading}
          onClose={() => setIsSystemInfoOpen(false)}
          onRetry={openSystemInfo}
        />
      ) : null}
    </div>
  );
}

function SystemInfoDialog({
  backendInfo,
  error,
  isLoading,
  onClose,
  onRetry,
}: {
  backendInfo: SystemInfo | null;
  error: string | null;
  isLoading: boolean;
  onClose: () => void;
  onRetry: () => void;
}) {
  const versionsComparable = backendInfo ? isReleaseVersion(frontendBuildInfo.version) && isReleaseVersion(backendInfo.version) : false;
  const versionsMatch = versionsComparable && frontendBuildInfo.version === backendInfo?.version;
  const statusLabel = versionsComparable ? (versionsMatch ? "前后端版本一致" : "前后端版本不一致") : "版本信息未完整注入";
  const statusTone = versionsComparable
    ? versionsMatch
      ? "border-mint-300/30 bg-mint-300/10 text-mint-200"
      : "border-amberline/30 bg-amberline/10 text-amber-100"
    : "border-white/10 bg-white/[0.035] text-slate-400";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end bg-black/62 px-0 backdrop-blur-sm sm:items-center sm:justify-center sm:px-4"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        aria-label="系统信息"
        aria-modal="true"
        className="flex max-h-[100dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-lg border border-mint-300/20 bg-ink-900 shadow-soft-glow sm:max-h-[88vh] sm:rounded-lg"
        role="dialog"
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/10 p-4 sm:p-5">
          <div className="min-w-0">
            <div className="mb-2 flex items-center gap-2 text-sm text-mint-300">
              <Info size={17} />
              System Information
            </div>
            <h2 className="text-xl font-semibold text-slate-50">系统信息</h2>
            <p className="mt-1 text-sm leading-6 text-slate-500">用于确认当前浏览器前端与后端服务的实际构建版本。</p>
          </div>
          <button
            className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.035] text-slate-300 transition hover:border-mint-300/30 hover:text-mint-300"
            type="button"
            aria-label="关闭系统信息"
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.025] p-4">
            <div>
              <div className="text-xs text-slate-500">当前软件版本</div>
              <div className="mt-1 text-2xl font-semibold text-slate-50">{formatVersionLabel(frontendBuildInfo.version)}</div>
            </div>
            <span className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${statusTone}`}>{statusLabel}</span>
            <a
              className="text-sm font-medium text-mint-300 underline underline-offset-4"
              href="https://github.com/AlfredZhao/trustedKnowledge/releases?q=tk-v"
              target="_blank"
              rel="noopener noreferrer"
            >
              下载 tk 命令行工具（GitHub Releases）
            </a>
          </div>

          {error ? (
            <div className="mb-4 rounded-lg border border-amberline/25 bg-amberline/10 p-3 text-sm leading-6 text-amber-100/80">
              <div>{error}</div>
              <button className="mt-2 text-xs font-medium text-amber-100 underline underline-offset-4" type="button" onClick={onRetry}>重新读取</button>
            </div>
          ) : null}

          <div className="grid gap-4 md:grid-cols-2">
            <SystemInfoCard
              icon={<Monitor size={17} />}
              title="前端构建"
              rows={[
                ["版本", formatVersionLabel(frontendBuildInfo.version)],
                ["Git Commit", shortCommit(frontendBuildInfo.gitCommit)],
                ["构建时间", formatBuildTime(frontendBuildInfo.buildTime)],
                ["部署模式", formatDeploymentMode(frontendBuildInfo.deploymentMode)],
              ]}
            />
            <SystemInfoCard
              icon={<Server size={17} />}
              title="后端服务"
              loading={isLoading}
              rows={backendInfo ? [
                ["版本", formatVersionLabel(backendInfo.version)],
                ["Git Commit", shortCommit(backendInfo.git_commit)],
                ["构建时间", formatBuildTime(backendInfo.build_time)],
                ["部署模式", formatDeploymentMode(backendInfo.deployment_mode)],
              ] : []}
            />
          </div>

          {backendInfo ? (
            <div className="mt-4 grid gap-3 rounded-lg border border-white/10 bg-white/[0.025] p-4 sm:grid-cols-2">
              <SystemInfoMetric icon={<Clock3 size={16} />} label="后端启动时间" value={formatBuildTime(backendInfo.started_at)} />
              <SystemInfoMetric icon={<TimerReset size={16} />} label="本次运行时长" value={formatUptime(backendInfo.uptime_seconds)} />
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function SystemInfoCard({ icon, title, rows, loading = false }: { icon: ReactNode; title: string; rows: string[][]; loading?: boolean }) {
  return (
    <section className="rounded-lg border border-white/10 bg-white/[0.025] p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-medium text-mint-300">{icon}{title}</div>
      {loading && rows.length === 0 ? <div className="text-sm text-slate-500">正在读取…</div> : rows.length > 0 ? (
        <dl className="space-y-2.5">
          {rows.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[88px_minmax(0,1fr)] gap-3 text-sm">
              <dt className="text-slate-500">{label}</dt>
              <dd className="min-w-0 break-all text-slate-200">{value}</dd>
            </div>
          ))}
        </dl>
      ) : <div className="text-sm text-slate-500">暂无可用信息</div>}
    </section>
  );
}

function SystemInfoMetric({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return <div className="flex min-w-0 items-start gap-2.5"><span className="mt-0.5 text-mint-300">{icon}</span><div className="min-w-0"><div className="text-xs text-slate-500">{label}</div><div className="mt-1 break-all text-sm text-slate-200">{value}</div></div></div>;
}

function isReleaseVersion(value: string): boolean {
  return /^v?\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(value.trim());
}

function formatVersionLabel(value: string): string {
  const normalized = value.trim();
  if (!normalized || normalized === "unknown") return "版本未知";
  if (normalized === "development") return "开发模式";
  return normalized.startsWith("v") ? normalized : `v${normalized}`;
}

function shortCommit(value: string): string {
  const normalized = value.trim();
  return !normalized || normalized === "unknown" ? "未知" : normalized.slice(0, 12);
}

function formatBuildTime(value: string): string {
  const normalized = value.trim();
  if (!normalized || normalized === "unknown") return "未知";
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? normalized : parsed.toLocaleString("zh-CN", { hour12: false });
}

function formatDeploymentMode(value: string): string {
  if (value === "container") return "Container";
  if (value === "development") return "Development";
  if (value === "production") return "Production";
  return value || "未知";
}

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分钟`;
  return `${minutes} 分钟`;
}

function LlmBatteryIndicator({
  remainingPercent,
  hasUsage,
  onClick,
}: {
  remainingPercent: number;
  hasUsage: boolean;
  onClick: () => void;
}) {
  const isLow = hasUsage && remainingPercent < 20;
  const tone = isLow ? "border-red-400 text-red-300" : "border-mint-300 text-mint-300";
  const fillTone = isLow ? "bg-red-400" : "bg-mint-300";
  const displayPercent = Math.round(remainingPercent);
  const label = hasUsage ? `LLM 剩余 ${displayPercent}%，查看 AI 用量详情` : "暂无 LLM 用量采样，查看 AI 用量详情";

  return (
    <button
      className="group -mr-1 -mt-1 flex shrink-0 items-center gap-2 rounded-lg px-1 py-1 text-left transition hover:bg-white/[0.035] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-mint-300/70"
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <span className="text-xs font-medium text-slate-400">LLM</span>
      <span className="flex items-center" aria-hidden="true">
        <span className={`relative h-7 w-14 rounded-[5px] border-2 ${tone}`}>
          <span className="absolute inset-[3px] overflow-hidden rounded-[2px]">
            <span className={`absolute inset-y-0 left-0 rounded-[2px] ${fillTone} animate-[battery-fill_700ms_ease-out] transition-[width,background-color] duration-700 motion-reduce:animate-none motion-reduce:transition-none`} style={{ width: `${remainingPercent}%` }} />
          </span>
          <span className="absolute inset-0 z-10 grid place-items-center text-[11px] font-bold leading-none text-white mix-blend-difference">{hasUsage ? `${displayPercent}%` : "--"}</span>
          <span className={`absolute -right-[5px] top-1/2 h-2.5 w-1 -translate-y-1/2 rounded-r-sm ${fillTone}`} />
        </span>
      </span>
    </button>
  );
}

function OverviewSectionHeader({
  icon,
  title,
  actionLabel,
  onAction,
}: {
  icon: ReactNode;
  title: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-mint-300">
        {icon}
        <span className="truncate">{title}</span>
      </div>
      <button
        className="shrink-0 rounded-lg border border-white/10 bg-white/[0.035] px-3 py-2 text-xs text-slate-300 transition hover:border-mint-300/30 hover:bg-white/[0.055] hover:text-mint-300"
        type="button"
        onClick={onAction}
      >
        {actionLabel}
      </button>
    </div>
  );
}

function OverviewEmpty({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <div className="grid min-h-[160px] place-items-center rounded-lg border border-white/10 bg-white/[0.025] p-6 text-center">
      <div>
        <div className="mb-3 flex justify-center text-slate-600">{icon}</div>
        <div className="text-sm font-medium text-slate-400">{title}</div>
      </div>
    </div>
  );
}

function OverviewInlineError({ message }: { message: string }) {
  return (
    <div className="mb-4 flex items-start gap-2 rounded-lg border border-amberline/25 bg-amberline/10 p-3 text-sm leading-6 text-amber-100/80">
      <TriangleAlert className="mt-0.5 shrink-0 text-amberline" size={15} />
      <span>{message}</span>
    </div>
  );
}
