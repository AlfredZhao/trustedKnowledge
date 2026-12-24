# Regression Notes / 防回归记录

This file records bugs that were easy to reintroduce, especially when the fix depends on a non-obvious ordering, database driver behavior, or cross-module contract.
Use it as a checklist before changing nearby code.

## AIBS 图文双栏列表

- 症状与触发：单层无序列表右侧配图正常，左侧却显示原始圆点。
- 根因：图文组合先于通用卡片排版，只识别连续编号；显式双栏把前缀拼入正文。
- 安全模式：按栏宽扣除竖条或编号后测量正文，显式双栏不挤占原有图片空间，嵌套项不扁平化。
- 回归：`markdown-office.spec.ts` 的 `illustrated steps` 验证自动与显式双栏的卡片、竖条、图片比例及桌面和手机边界。

## AIBS 表格与结论、单页约束、右侧单图

- 症状与触发：首列长文本导致整行出现大片空白，结论在续页孤立居中；单图被左侧代码高度限制。
- 根因：三列固定 15/40/45，表格没有预留结论空间，自动续页和独立强调页共用居中逻辑，截图候选仅允许两图。
- 安全模式：按实际换行比较列宽并在续页保留表头和数据；单页试排成功后再提交几何与代码备注；单图放大不改变显式栏宽、宽高比或页脚边界。
- 回归：`scripts/office-export/test_export.py` 中表格、单页和错误行测试，`markdown-office.spec.ts` 中单页快捷入口、真实预览、单图与容量失败测试。

## AIBS 关系树和双截图的版面利用

- 症状与触发：短说明和中文关系树分成两个全宽块；左侧代码和右侧两张截图一起展示时，截图被压得很小。
- 根因：短代码使用固定栏宽且对树形连接符和汉字统一按两个字符估宽；两图的可用高度受全宽标题、子标题限制。
- 安全模式：仅对有明显分支的短文本试排多个宽度，保持原文可编辑；只在演示页布局完成后评估右栏独立高度，先确认标题、子标题和两图的尺寸均安全，再一次性更新几何信息。禁止覆盖全宽正文和页脚。
- 回归：`test_tree_caption_uses_two_colors_without_changing_editable_source`、`test_demo_images_gain_space_without_covering_title_or_footer` 重开 PPTX 检查样式、文字、坐标、备注与回退；浏览器 `tree captions` 检查桌面和手机画布。

## AIBS 双栏结束后应继续全宽排版

- 症状与触发：短双栏后仍有空间，但结论、普通正文或下一组双栏被强制推到下一页。
- 根因：旧逻辑要求至少剩余 70% 页高，分配整页剩余空间并将纵坐标直接移到底部。
- 安全模式：分别计算两栏最小高度和自然高度，按较高一栏推进，允许代码窗口缩短；预留紧随内容的空间，略过备注但不跨越分页或章节。
- 回归：`test_flow_columns_preserve_boundaries_and_use_actual_height` 检查不同栏高、连续双栏、截图和分页；`markdown-office.spec.ts` 覆盖快捷插入与实测结论条位置。

## AIBS 显式双栏不能按普通分页处理

- 症状与触发：两段长代码、代码与多张截图容易被分到不同页；尾页合并也可能移动单栏。
- 根因：自动成组只处理特定相邻块，普通分页会断开备注归属，代码投影通常基于全页宽度。
- 安全模式：在代码和公式之外记录指令行号，使用带指令文本的 break 标记，整组测量并锁定页面；按实际栏宽截取 PPT 片段，保留独立源码及备注。
- 回归：`scripts/office-export/test_export.py` 验证比例、堆叠、备注、Word 顺序及错误行；`frontend/tests/markdown-office.spec.ts` 验证双代码窗口、围栏字面量、手机与桌面图片弹窗。

## Office 导出处理不可见控制字符

- 症状与触发：粘贴含 U+000B 的标题后，整篇预览和导出返回 422。
- 根因：对所有字符串统一拒绝 XML 非法字符，未区分展示文本与代码。
- 安全模式：在 OfficeRequest 中仅规范化展示副本，保留制表符、换行和 Unicode；代码及链接拒绝改写，返回位置和字符编号，不回显原文。
- 回归：backend/tests/office_export_checks.py 覆盖标题、表格、备注、元数据、链接、代码行号及错误隐私。

## AIBS 交互代码窗口与 PPTX 必须使用同一份完整源码

- 症状与触发：长 SQL 或超宽单行被拆成多页；单页展示时若直接复用静态片段，会造成复制不全、混入行号或丢失尾部代码。
- 根因：普通分页文本框只包含当前片段，也无法响应局部滚动。幻灯片级键盘事件可能误处理代码区内的导航。
- 安全模式：从原始块读取和复制，在最终分页后按块 ID 写入备注，静态片段只供 PPTX 展示。每个窗口独立记录行列位置；专注模式隔离按键，预览和下载共用预设。
- 防线：`test_code_windows_keep_notes_and_paginated_mode_is_lossless`、`test_wide_line_and_multiple_independent_windows`、浏览器 `long SQL scrolls` 和离线文件校验。

## AIBS 自动分页不能制造孤句、丢失结论样式或错置备注

- 症状与触发：技术对象名之后出现额外空白，末句被推到下一页；长结论或剩余空间不足时，强调条变成普通正文。
- 根因：等宽代码按普通字体估算，顺序排版不复查相邻页面；结论的语义识别与当前页能否放下绑定。
- 安全模式：按行内样式测量，只复查自动分页，优先减小间距、再缩正文或移动完整行。结论先识别再分页；最终按前一内容块末片绑定显式备注，绝不因空间不足隐藏正文。
- 防线：`test_compact_identifier_tail_and_keep_explicit_boundaries`、`test_overflow_preserves_takeaway_and_moves_support_with_it`、`test_long_takeaway_keeps_whole_sentences_and_notes_on_last_fragment`，以及浏览器 `speaker notes` 和原生 Office 文件回读。

## AIBS 数学公式应在生成图片时验证字形和边界

- 症状与触发：Attention 等含运算符、分式及末尾斜体字母的公式，等号与 softmax 重叠，末尾 V 不完整；列表行内公式前的短标记也可能溢出。
- 根因：克隆计算样式并筛选字体格式后，图片中数学字体与原 DOM 排版度量不一致；短文本框未留足两侧内边距。仅扩大图片边距不能恢复字距。
- 安全模式：保留 KaTeX 结构和相对尺寸，等待字体就绪后测量可见范围，在独立容器中嵌入样式和字体再转 PNG，文本测量计入左右边距。
- 防线：浏览器测试 `Attention formula` 检查等号两条独立笔画、末尾字母与右边距及混合列表溢出；`real browser IR` 覆盖图形导出。

## AIBS 标题和正文分区不能把冒号留在正文开头

- 症状与触发：把 `**观点**：说明` 分栏时正文出现孤立冒号。
- 根因：只用加粗范围切分，未考虑加粗范围内外的分隔符。
- 安全模式：只在分区边界计算标题末端和正文起点，不改原始 runs，不清理正文中的时间、比例和 URL。
- 防线：`test_list_separators_are_visual_only_and_scoped_to_the_label_boundary` 覆盖四种写法，`AIBS measured grids` 验证展开时还原。

## AIBS 列表不能因嵌套或标题占位丢失样式

- 症状与触发：相邻四级标题带短列表时第二组标题留在页尾，列表变回普通圆点；多层列表整组丢失背景。
- 根因：卡片预排遇到任意非零层级或剩余空间不足直接返回空，标题已单独输出。
- 安全模式：先按组测量再输出；短组并排，深层按父子关系预留空间。竖条只作装饰，展开本页从原始块还原标记，不重复或改写正文。
- 防线：脚本测试 `test_tree_cards_keep_siblings_and_deep_order`、`test_prose_paginates_losslessly_and_rails_follow_multiline_bodies` 和浏览器 `AIBS tree cards` 覆盖层级、分页、标记及桌面/移动端边界。

## 新环境保存模型配置不能依赖旧版配置表

- **Symptom**：在管理界面首次保存执行模型时报 `Oracle rejected the LLM config update`，错误包含 `ORA-06550` 和 `ORA-00942: table or view does not exist`。
- **Trigger**：目标 Schema 已通过当前安装器创建 `AI_LLM_MODEL_CONFIGS`，但作为全新环境不存在旧版单模型表 `AI_LLM_CONFIGS`。
- **Root cause**：`ensure_llm_config_table()` 的匿名 PL/SQL 块使用静态 SQL 引用可选旧表；Oracle 在编译匿名块时就解析表名，因此缺表错误发生在块内异常处理器生效之前。
- **Safe pattern**：兼容迁移引用可选旧对象前，必须先通过数据字典确认对象存在；旧对象不存在时直接跳过，不能依赖同一静态 PL/SQL 块捕获 `ORA-00942`。当前模型配置表仍应由 `scripts/database/oracle/install.sql` 管理。
- **Guardrail**：`backend/tests/test_llm_model_configs.py` 分别模拟旧表不存在和存在，验证新环境不会执行兼容 `MERGE`，旧环境仍只执行一次导入。

## How to Add an Entry

When fixing a bug with meaningful regression risk, add a short entry with:

- Symptom: the user-visible failure or exact error.
- Trigger: the specific condition that exposes it.
- Root cause: the implementation mistake, not just the failing line.
- Safe pattern: the rule future changes must preserve.
- Guardrail: the test or verification that should fail if the bug returns.

Keep entries concrete. Prefer file paths, function names, SQL placeholders, and test names over broad advice.

## AIBS 短代码块与横向图片应支持安全双栏排版

- **Symptom**：Markdown 中很短的围栏代码块后紧跟横向图片时，即使幻灯片左右空间足够，代码仍占据全宽，图片经常被排到下一页。
- **Trigger**：AIBS 幻灯片内容包含非 Mermaid 的 `code` 块，下一块是横向普通图片；同类的短普通段落加图片已经可以使用左文右图布局。
- **Root cause**：双栏候选识别只接受连续 `paragraph`，没有接受独立的 `code`；代码先按全宽消耗纵向空间，后续图片再因剩余高度低于最小可读高度而换页。这不是显式的“代码后图片必须分页”规则，而是双栏分组遗漏了代码类型。
- **Safe pattern**：只允许单个、非 Mermaid 且按左栏宽度计算后行数较少的代码块与紧随其后的横向图片组成双栏。代码允许在左栏内有限换行，必须继续使用 `code_pt`、等宽代码标记和可编辑文本，其文本框及底纹宽度不得超过左侧分区；换行后仍过长的代码必须回退到原有全宽排版，不得裁切或过度缩小。图片继续保持原始比例和最小可读宽度。
- **Guardrail**：验证短 SQL 代码和需要有限换行的单行代码均与横向图片位于同一页，代码在左、图片在右，代码元素保留 `code=True` 与 `code_pt` 且宽度小于半页；验证换行后超过安全行数的长代码不进入双栏并保持全宽。运行 `python -m pytest backend/tests/test_office_export.py -q`。

## Markdown 快捷键不能依赖编辑框焦点或响应式隐藏副本

- **Symptom**：`⌘/Ctrl + Enter`、`⌘/Ctrl + \\` 或 `⌘/Ctrl + Shift + Enter` 有时无响应，必须先点击 Markdown 编辑框或幻灯片按钮；桌面与移动端区域同时挂载时还可能执行错误区域或重复执行。可信工厂还可能在快捷保存后重新打开幻灯片仍看到旧正文，而点击“保存任务内容”正常。
- **Trigger**：焦点位于筛选框、列表、导航按钮或页面空白处；Markdown 当前显示为预览；页面含多个 Markdown 入口、弹窗或 CSS 隐藏的响应式副本；使用非美式键盘布局输入反斜杠。
- **Root cause**：保存原先只绑定 textarea 的 React `onKeyDown`；编辑/预览切换由各业务组件分别监听；幻灯片使用独立注册表且只记录按钮焦点/悬停。三套机制对焦点、事件冒泡和可见区域的判断不一致，`event.code === "Backslash"` 也对键盘布局过于严格。可信工厂外层与编辑器还重复注册保存动作，外层 effect 只依赖“是否可保存”等布尔值，正文变化后仍持有进入编辑时的 `onSaveItem` 闭包，因此快捷键可能提交旧草稿。
- **Safe pattern**：所有公共 Markdown 快捷键通过 `markdownSlidesShortcut.ts` 的页面级捕获监听统一调度。业务区域注册 root、动作和实时禁用条件；调度器排除 `inert`、`hidden` 和不可见节点，优先当前模态框，再按事件目标、最近交互节点及唯一可见区域选择且只执行一次。反斜杠同时识别 `event.key` 和 `event.code`；输入法组合、重复键、错误平台修饰键和禁用状态不得触发。需要覆盖编辑与预览的业务级保存入口只能注册一次，并通过每次渲染更新的 ref 读取最新 disabled 状态和保存函数，不能让 effect 闭包冻结业务草稿。
- **Guardrail**：`frontend/tests/markdown-slides.spec.ts` 将焦点放在页面筛选框后验证保存会提交刚修改的最新正文、编辑/预览切换和幻灯片仍立即响应；可信工厂手工验证修改任务正文后依次按 `⌘/Ctrl + Enter`、`⌘/Ctrl + Shift + Enter`，幻灯片必须显示新正文；`frontend/tests/personal-secret-editor.spec.ts` 验证原有 macOS 私密备注保存快捷键。运行 `cd frontend && npm run build`，并检查桌面/手机、普通页面/弹窗、编辑/预览和多个可见区域。

## 幻灯片手工刷新必须读取当前编辑器，同时保留独立快照边界

- **Symptom**：幻灯片打开后无法看到编辑器的后续修改，只能关闭重开；另一标签页已经保存数据库正文，但刷新仍显示打开时的旧内容；或者增加同步后，旧放映窗口在未点击刷新时被其它文稿覆盖，刷新后又跳回无关页码。
- **Trigger**：桌面新标签页或手机页内放映保持打开时修改未保存 Markdown；在另一浏览器标签页保存同一记录；同一编辑器连续打开多个放映窗口；在默认阅读或 AIBS 模板中从中间页刷新；重新加载放映标签页。
- **Root cause**：`openSlideWindow()` 原先只保存点击时快照，子窗口首次接收后不再请求；若直接把快照改成持续推送，又会破坏独立放映和用户可控更新语义。页码在重新分页后不稳定，不能作为刷新定位依据。AIBS 初版刷新还没有消费父窗口的刷新通知，并且只以 Markdown 字符串变化作为重排条件，相同文本刷新或仅刷新版本变化时会永久保留“正在读取”状态。
- **Safe pattern**：初次打开和普通重载继续读取该窗口自己的已确认快照；“刷新内容”通过公共可选加载器读取业务模块的最新来源，并将结果更新为该窗口的新基准。可信工厂在当前标签页有明确未保存编辑时返回本地草稿，否则必须调用 `getBlogFactoryItem(id)` 获取数据库最新 `task_content`，不能把组件旧 props 当作服务器最新值。请求携带当前页源码行与递增刷新版本；默认阅读按锚点重新分页，AIBS 必须消费刷新通知、清空 `sourceCache` 并重新排版，同时保留当前导出设置。刷新保持手工触发，不自动监听每次输入；会话失效时不得跨会话回退。
- **Guardrail**：`frontend/tests/markdown-slides.spec.ts` 覆盖 `Ctrl/Command + Shift + Enter`、本标签页未保存正文、数据源加载器返回另一标签页已保存正文、多个放映窗口隔离、刷新后重载、AIBS 刷新重排及完成反馈、会话失效和布局可达性；运行 `cd frontend && npm run build` 和 `npm run test:slides`。

## 信息录入直接送入博客工厂必须显式确认且保持幂等

- **Symptom**：把知识状态改为“已发布”后博客工厂仍无记录；重复点击送入产生多条任务；已有博客工厂正文被再次送入静默覆盖；未保存的表单内容与任务快照不一致。
- **Trigger**：从信息录入编辑已保存知识，跳过知识加工直接送入；对已经送入过的知识重复操作；表单存在未保存修改、状态为 `跳过`，或手机端确认后切换页面。
- **Root cause**：`AI_QA_LIB.BLOG_STATUS` 只是状态字段，不会自动创建 `AI_BLOG_FACTORY` 行；复用普通知识加工保存入口而不区分直接送入会改变原有重复加工语义；只在前端防重复无法抵抗双击和并发请求。
- **Safe pattern**：使用专用 `POST /api/blog-factory/from-knowledge`；前端仅对已保存且无未保存修改、非 `跳过` 的知识开放“送入博客工厂”，确认弹窗允许检查任务 Markdown。后端先锁定源知识，再按 `knowledge_id + user_id` 查找已有任务；存在则返回最近任务并重新同步源状态，不更新任务正文，不新增记录。普通 `POST /api/blog-factory` 继续服务知识加工，不套用直接送入的去重规则。
- **Guardrail**：运行 `python -m pytest backend/tests/test_conversions.py backend/tests/test_blog_factory_bindings.py -q` 和 `cd frontend && npm run build`。手工验证桌面/手机、深浅主题下按钮禁用原因、确认/取消、默认 H1、编辑任务正文、成功跳转、已手工设为“已发布”但无任务的知识、重复送入打开已有任务，以及未点击确认时无数据库写入。

## 可信知识本地导入不能绕过人工确认或覆盖已有草稿

- **Symptom**：选择 Markdown/TXT 后直接写入数据库、已有标题/正文被静默覆盖，或 Markdown 中的本地图片看似导入但保存后无法显示。
- **Trigger**：空白或已填写的可信知识表单导入 `.md`、`.markdown`、`.txt`，文件含 Front Matter、首个 H1、GB18030/UTF BOM、相对路径图片，或用户切换为待办录入。
- **Root cause**：把文件选择事件直接连接保存接口；未区分替换与追加；将浏览器无法读取的 Markdown 相对路径误当成已上传媒体；复用服务端上传链路会无必要地发送原始文件。
- **Safe pattern**：`frontend/src/utils/knowledgeImport.ts` 只在浏览器解析不超过 2 MB 的文本文件；导入结果只更新 `KnowledgeDraft`，最终仍由现有提交按钮保存。非空草稿必须显示替换/追加/取消弹窗；追加保留已有元数据，只补空字段。相对路径图片只保留语法并提示用户通过编辑器上传；待办模式不显示该可信知识导入入口。
- **Guardrail**：运行 `cd frontend && npm run build`。手工验证桌面/手机、深浅主题下空表单直接填入、非空表单替换/追加/取消、Markdown 预览、Front Matter/H1/TXT 标题识别、相对图片提示、错误扩展名/空文件/超过 2 MB，以及导入后未点击“提交到知识库”时服务端无写入。

## 待办置顶必须在服务端分页前排序，并随状态退出自动清除

- **Symptom**：置顶只在当前页生效，刷新或换设备后失效；取消置顶没有回到按创建时间排列的位置；已完成事项仍显示在置顶区。
- **Trigger**：从第二页置顶、多个事项连续置顶、取消置顶，或将已置顶事项从 `处理中` 改为其他状态。
- **Root cause**：仅在前端对当前页数组排序无法跨服务端分页；把置顶作为普通布尔值也无法表达“最近置顶优先”；状态更新未同步清理置顶时间会留下失效置顶。
- **Safe pattern**：使用 `AI_TODO_ITEMS.PINNED_AT` 持久化置顶时间；`list_todos` 必须在 `OFFSET/FETCH` 前按“处理中且已置顶、置顶时间倒序、创建时间倒序、ID 倒序”排序。置顶接口在行锁内校验当前状态；`update_todo` 将状态改离 `处理中` 时必须同时清空 `PINNED_AT`。取消置顶只清空时间，不修改创建时间。
- **Guardrail**：运行 `cd backend && python -m pytest tests/test_todos.py -q`，覆盖置顶状态校验、排序 SQL 和状态退出时自动清除；运行 `cd frontend && npm run build`。手工验证桌面/移动端中从非首页置顶会回到第一页顶部，连续置顶按最近操作排序，取消置顶恢复正常顺序。

## Vite 开发服务不得使用可远程利用版本或默认暴露到局域网

- **Symptom**：页面闲置时突然出现 `[plugin:vite:import-glob] Unknown glob option "RCE_B64:..."`；前端日志中出现 `Function(globalThis.Buffer.from(...))`，并可能包含环境凭据或内网信息。
- **Trigger**：使用受 GHSA-p4f5-76q4-ffq7 影响的 Vite 6.4.5 及以前版本，且开发服务绑定 `0.0.0.0`、可被不可信网络访问。
- **Root cause**：Vite `import.meta.glob` 选项解析会对攻击者控制的对象键执行属性访问，导致开发服务端 Node.js 进程中的远程代码执行；项目同时使用 `--host 0.0.0.0` 扩大了可访问面。
- **Safe pattern**：`frontend/package.json` 必须要求 Vite `^6.4.6` 或已修复的更高主版本，锁文件不得回退到受影响版本。本地启动默认只监听 `127.0.0.1`；内网反向代理临时访问只能通过 `TRUSTED_KNOWLEDGE_VITE_ALLOWED_HOSTS` 添加逗号分隔的精确域名，不得使用通配放行或 `allowedHosts: true`。需正式对外服务时应构建静态前端并通过 Nginx 发布，不得将 Vite 开发服务直接暴露到公网。
- **Guardrail**：运行 `node -p "require('./frontend/node_modules/vite/package.json').version"` 应输出 `6.4.6` 或更高安全版本；`cd frontend && npm run build` 必须通过；检查 `frontend/vite.config.ts` 及 `scripts/start-frontend.sh` 仍默认使用 `127.0.0.1:8021`，且空白白名单继续拒绝非本机域名。若日志出现 `RCE_B64`，必须按已成功入侵处理，立即轮换日志/回响中出现的所有凭据，不得仅关闭浏览器 overlay。

## AIBS Office 导出：嵌套列表不能被扁平化或重复拼接

- **Symptom**：导出含缩进列表的 Markdown 时提示“暂不支持嵌套列表”，或取消拦截后父项重复包含子项文字、PPTX/DOCX 丢失层级。
- **Trigger**：有序/无序列表嵌套、混合列表、非 1 起始编号，或列表跨页。
- **Root cause**：`officeSource.ts` 曾按顶层 `li` 调用递归的 `runs(item)`，它会连同子列表内容一起读取；Office IR 也没有层级字段，后端只能按同一左边距排版。
- **Safe pattern**：递归遍历 `ul/ol > li`，父项只读取非 `ul/ol` 的直接子节点，再单独导出子列表；通过受限的 `listLevel`（0～5）传递层级。PPTX 预览/文件和 DOCX 都必须按该层级缩进，列表文字保持可编辑的显式项目符号/编号。
- **Guardrail**：`frontend/tests/markdown-office.spec.ts` 验证混合嵌套列表 IR、编号和预览缩进；`backend/tests/office_export_checks.py` 验证 0～5 层约束以及 PPTX/DOCX 输出中的列表内容与缩进。

## 幻灯片：三级标题不能与下一三级标题挤在同页或孤立在页尾

- **Symptom**：同一页同时出现 `①`、`②` 等三级标题，或 `②` 留在页尾而正文翻到下一页，阅读层级不清晰。
- **Trigger**：H3 小节连续出现，或当前页剩余空间只能容纳标题、不能容纳其首个内容块。
- **Root cause**：默认阅读分页器与 AIBS `Planner` 只把 H1/H2 当作章节边界，H3 按普通正文流式排版；初版修复又把“已出现 H3”状态附着在当前页，自动续页会丢失该状态。
- **Safe pattern**：同一页只放一个 H3；遇到下一 H3 时先分页。H3 入页前预留首个后续内容块的最小空间，默认阅读和 AIBS 都将“当前 H2 章节已开始 H3”状态保留跨自动续页，直到下一个 H2 才清空。
- **Guardrail**：`frontend/tests/markdown-slides.spec.ts` 验证默认阅读中两个 H3 分页、标题与正文同页及首个 H3 跨页后的边界；`backend/tests/office_export_checks.py` 验证 AIBS 布局为每个 H3 创建独立正文页，并防止下一 H3 进入前一小节续页。

## AIBS 图片不能为了留在当前页而缩成不可读缩略图

- **Symptom**：横向界面截图被居中压缩成页面中部的小图，四周留白过大，截图文字和节点无法辨认；短介绍与图片没有形成常见的左文右图版式。
- **Trigger**：正文或三级标题后先出现短段落/列表，再出现横向 Markdown 图片；或者当前页在排完文字后只剩约 120pt～180pt 高度。
- **Root cause**：`Planner.graphic()` 优先把图片塞进当前页剩余空间，并允许普通图片缩到约 120pt 高；布局器逐块提交文字，遇到图片时已无法把前面的短文字重新组织成双栏。
- **Safe pattern**：`Planner.build()` 在提交连续短段落前向后识别紧邻的横向图片，满足最多 5 段、合计不超过 9 行时由 `text_graphic()` 一次生成左文右图版式；图片使用 contain 语义保持比例和完整画面。其它普通图片只能适度缩小，低于可读高度时必须通过 `room()` 换到续页；公式保留独立的小尺寸策略。H3 的空间预留必须识别同一文字图片组，避免标题与双栏内容分离。
- **Guardrail**：`backend/tests/office_export_checks.py` 验证短文字与横向截图位于同页不同列、图片比例不变且宽度达到正文区 45%，并验证长文字后的截图会换页且高度不低于 180pt。运行 `python -m pytest backend/tests/test_office_export.py -q`；依赖完整时再运行 `python -m unittest discover -s scripts/office-export -p 'test_*.py' -v`。

## Markdown 行内删除线与下划线：跨渲染/导出格式一致

- **Symptom**：编辑器插入删除线或下划线后，预览、幻灯片、复制、增强 HTML 或 Office 导出中的任一链路显示原始标记或丢失格式。
- **Trigger**：对选区或空光标点击工具栏的“删除线”“下划线”，再次点击取消格式；内容进入表格、标题、列表、幻灯片、富文本复制、增强 HTML 或 PPTX/DOCX。
- **Root cause**：Markdown 内联解析、离线增强 HTML 解析和 Office HTML→IR→文件生成是独立链路；下划线不是 CommonMark 标准，不能依赖浏览器将原始 HTML 自动解释。
- **Safe pattern**：删除线统一使用 `~~text~~` 并渲染为 `<del>`；下划线统一使用项目扩展 `++text++` 并渲染为 `<u>`。工具栏复用受控 textarea 的选区/滚动恢复；所有渲染器同步解析。Office IR 用 `underline`、`strike` 显式传递，网页画布、PPTX 和 DOCX 分别渲染，不能静默降级为纯文本。
- **Guardrail**：Markdown 渲染和编辑器专项测试覆盖空选区、整行含尾换行、取消格式及嵌套；`npm run test:slides` 覆盖幻灯片，`npm run test:office` 与 `scripts/office-export/test_export.py` 覆盖 Office IR 和导出格式。

## 个人机密：大备注编辑区与私密 Markdown 预览

- **Symptom**：新增/编辑机密时备注最低只有 120px，长备注难以阅读；增高或引入公共 Markdown 预览时需防止手机操作区不可达、切换丢失原文/编辑位置及隐式资源请求。
- **Trigger**：桌面或手机横竖屏编辑长备注，切换编辑/预览，备注包含宽表格、长代码、图片、HTML 或 Mermaid，保存中/保存失败，关闭重开或切换记录。
- **Root cause**：普通备注 textarea 的最低高度过小；直接套用通用预览会允许图片和图表渲染；复用可上传或导出的编辑器不适合私密内容。
- **Safe pattern**：`PersonalSecretEditorForm` 的编辑、预览和空态均至少 360px，保留原弹窗视口上限及内部滚动；原 textarea 在切换时只隐藏不卸载，按记录 key 隔离状态。`MarkdownPreview privateContent` 在生成 HTML 时禁止图片（不是挂载后删除），Mermaid 回退源码，HTML 仍转义，链接采用显式协议白名单且不发送 referrer，不提供幻灯片/导出。只读预览不改草稿、不持久化明文、不改变 API、4000 字符限制或后端加密。
- **Guardrail**：`cd frontend && npx playwright test --config playwright.personal-secrets.config.ts` 使用实际弹窗与合成数据，覆盖 1440/390/320/844px、深浅主题、360px 最低高度、空态、长表格/代码无外溢、保存原文、忙碌态/错误、关闭/换记录重置、选区滚动/高度保留，以及所有内联位置禁图、无资源请求/HTML 执行/明文持久化；普通 Markdown 图片/图表默认行为保持不变。测试仅请求拦截，不启动服务。

## 幻灯片纯放映：全屏退出与悬浮控件不得影响内容布局

- **Symptom**：需防止原生 Esc 退出全屏后继续关闭整个预览、退出后迟到的全屏请求重新占屏、控制栏显隐导致阅读分页反复变化，以及手机隐藏控件后无法退出。
- **Trigger**：阅读/AIBS 进入“幻灯片全屏”、浏览器拒绝或不支持全屏、已有工作区全屏、快速退出未完成请求、原生退出全屏、触摸唤出和键盘导航。
- **Root cause**：将纯放映状态等同于 Fullscreen API 状态；未区分全屏所有权与异步请求生命周期；将自动隐藏控件放入画布的正常布局。
- **Safe pattern**：`useSlidePresentation` 独立管理纯放映及全屏所有权，监听 `fullscreenchange`，抑制同次退出的 Esc，失效请求成功后释放全屏；保留预先存在的工作区全屏。悬浮栏绝对定位；桌面鼠标只允许底部中央热区和控件自身悬停显示，翻页键、页面点击及其它位置的鼠标移动不得唤出，离开热区后隐藏。`Tab` 聚焦必须继续显示以保证键盘可访问性，触摸设备保留轻触切换；加载或弹层状态仍可退出。阅读按现有锚点重新分页，AIBS 只缩放、不重建或请求导出。
- **Guardrail**：`cd frontend && npm run test:slides -- --grep 'pure presentation'` 覆盖桌面/移动横竖屏、深浅主题、阅读位置、固定页数/16:9、翻页不显示控件、底部热区显示、离开热区隐藏、显隐无重排、目录/详情、键盘 `Tab`、触摸、拒绝/不支持/原生全屏、全屏所有权及迟到请求；测试通过请求拦截运行，不启动服务。

## AIBS 网页预览：不渲染 WMF 降级占位框

- **Symptom**：切换 AIBS 模板或进入其纯放映时，右下角出现写有 `wmf` 的红色虚线框，但导出的 PPTX 中该位置是正常的品牌装饰。
- **Trigger**：PPTX 模板母版或版式含浏览器无法解码的 WMF 图片，预览接口将其以 `unsupported` 装饰返回。
- **Root cause**：`OfficeCanvas` 将仅供开发布局检查的 `unsupported` 标记直接渲染到面向用户的近似预览画布。
- **Safe pattern**：`OfficeCanvas` 只渲染带 `src` 的、浏览器可显示的模板装饰；无法渲染的 WMF 不占用正常布局流，也不显示诊断框。PPTX 导出路径必须继续保留模板中的原始 WMF，不能以隐藏网页标记为由删除 Office 图形。
- **Guardrail**：`cd frontend && npm run test:office -- --grep 'pure presentation AIBS'` 的预览 mock 注入 `unsupported: "wmf"` 装饰，并断言 `.office-canvas` 不包含 `wmf`；覆盖桌面/手机横竖屏及深浅主题，不启动服务。

## Office 导出：多图预算同步与长标题原文保真

- **Symptom**：33 张图被 24 个上限拒绝，第 13 张可能超过 12 MB；45 字符中英文标题出现 `Cover title requires a manually adapted layout`。
- **Trigger**：多图文章、跨行的中英混合封面/章节标题、管理员修改限额后继续使用已有快照。
- **Root cause**：前端/schema/worker/代理各自写死不一致的阈值；标题仅按 36 pt 两行估算，缺少长标题版式，逐字换行还能拆开英文标识符。
- **Safe pattern**：`OfficeLimits` 统一服务端策略，GET 接口登录且 no-store；API 将已验证策略写入私有临时文件而非接受客户端覆写，worker 再验证。前端每次获取策略并复检缓存。请求/输出预算由编码预算派生，代理仅放宽 Office 路径。像素、超时、CPU、内存和并发保护不能删除。
- **Safe pattern**：标题保留原始 `runs` 并单独生成 `line_runs`，保留单词/标识符，预览与 PPT 原生文本共用明确换行。封面至多三行、最低 28 pt，副标题/版本联动；章节和续页至多两行、最低 24 pt，标题不得进入正文区域。离线校验器同时校验实际显式换行与原文完整性，不能简单忽略所有文本差异。
- **Guardrail**：`office_export_checks.py` 覆盖配置边界、认证/no-store、64/65 个、48 MB 等值/超限、像素预算及真实长标题 PPTX/DOCX。`markdown-office.spec.ts` 覆盖配置失败重试、缓存复检、33 张图真实 worker、长标题桌面/手机深浅主题不溢出。`scripts/office-export/test_export.py` 覆盖样稿往返、标题样式/链接/标识符与续页；`python -m tests.office_export_stress` 验证 33/64 张独立合成截图，禁止用重复图片去重掩盖负载。

## Office 导出：动态版权年份与可定位的素材超限提示

### Symptom

PPTX 页脚固定为 2025，DOCX 固定为 2026；图片较多时只显示笼统的“图片数量或大小超过限制”，无法区分是哪一个上限。

### Trigger

新年份导出；图片、Mermaid 与公式合计超过 24 个，单个 Base64 超过 4,000,000 字节，或总编码超过 12,000,000 字节。

### Root Cause

版权配置写死年份且未在任务执行时解析；三种独立阈值共用一条错误，图表和公式的计数未说明。长错误在有最大高度的居中 flex 状态栏中还可能向上溢出。

### Safe Pattern

- `engine.load_template_profile()` 在每个任务中读取新配置，仅替换版权字段的 `{year}`，按 `Asia/Shanghai` 计算一次；在线 worker、离线 CLI 和 HTML 检查页复用同一份已解析配置。不得缓存启动年份、全局替换正文或改写二进制模板。
- `officeAssetLimits.ts` 使用服务端下发的上限（首次诊断修复时为 24 个/12 MB，后续默认改为 64 个/48 MB）；数量检查基于全部已解析素材，在获取图片/渲染图形前执行。编码检查标明单个与累计的区别、分类序号、简短名称及精确字节数；累计报错不能声称已经测得整篇大小。提示只在当前会话 UI 中展示，不记录正文/素材名称到日志。
- 错误状态采用可滚动块布局，长提示从开头可读，不挤掉手机端返回和重试操作；原正常/加载布局不变。

### Guardrail

`backend/tests/office_export_checks.py::CopyrightChecks` 覆盖 2026/2027、上海跨年边界、任务间不缓存、原文/配置/模板不变及真实 PPTX/DOCX/预览/离线输出。`frontend/tests/markdown-office.spec.ts` 覆盖 24/4 MB/12 MB 等值与超限边界、混合素材计数、失败前不请求媒体/导出 API、临时 DOM 清理、桌面/手机/横屏深浅主题和修改后重试。离线回归必须通过 `load_template_profile()` 获取配置，不能直接将 `{year}` 写进成品。

## Office 导出：会话隔离、HTTP 兼容与受限任务生命周期

### Symptom

需要防止会话切换后旧草稿继续发往后端或触发下载、外链图片携带 API 凭据、取消后临时任务占用不释放，以及普通 HTTP 部署导出 Mermaid 时出现 `crypto.randomUUID is not a function`。

### Trigger

导出等待图片/字体/接口期间退出或切换登录；图片链接指向其它站点或发生重定向；内容超大或客户端取消；通过局域网 HTTP 访问应用。

### Root Cause

只靠定时会话观察不足以阻止异步完成瞬间的旧下载；直接给 Markdown 任意 URL 套用带凭据的 fetch 会突破可信地址边界；无上限的请求/解码/排版容易耗尽资源；只取消断连监测任务可能与 ASGI 取消域交互。`crypto.randomUUID` 依赖安全上下文，不能作为普通 HTTP 部署的必需功能。

### Safe Pattern

- `officeSource.ts` 使用 inert template，在 DOM 图片生效前校验路径；只读取现有可信媒体 API、禁止重定向，不改变原媒体 API 的访问规则。服务端只接收有界 PNG 数据，不读取用户路径或抓外链。
- 沿用同一个 `sessionIdentity`，在源准备结束、API 调用前、预览回写和下载触发前检查；关闭/会话失效中止请求，清除临时 DOM，不把草稿或素材写入 localStorage。
- 请求先做字节上限检查，再严格验证 IR；生成进程有时间、并发、字符、页数、对象和图片解码上限。使用显式停止信号退出断连监测；成功、失败、取消、超时均终止工作进程并清理本任务临时目录。
- Mermaid 渲染 ID 使用和原幻灯片一致的 `crypto.getRandomValues`；不把 HTTPS-only API 当成局域网 HTTP 的前置条件。
- 公式栅格化时保留字形外伸安全边距，不能直接按行内 span 的矩形裁图，否则上标和斜体字符可能被切掉；集成测试检查公式像素与图片四边之间的空隙。
- 旧请求返回 401 时先核对会话身份，不能清除用户刚切换的新会话。
- 离线样稿与在线接口共用 `backend/app/services/office/engine.py`，禁止再复制第二套分页/Office 填充实现。结构检查不等于原生 Office 视觉验收。

### Guardrail

`cd frontend && npm run test:slides` 覆盖桌面/移动端、深浅主题、正常/加载/空白/失败/设置/详情、取消、会话切换不下载、外链不发请求和 HTTP 下真实 Mermaid/公式导出。`cd backend && python -m unittest tests.test_office_export -v` 在隔离 ASGI 环境检查认证、限流、请求大小、非法路径/链接/图片、临时文件清理及真实 Office 包；不接数据库或启停服务。

## Markdown 幻灯片不得裁切内容、误分页或泄漏草稿快照

### Symptom

需要防止一屏放映中长文章被裁切、按固定字数拆坏代码和表格、旋转后跳回首页，或不同文章/登录会话串用未保存草稿。也要避免放映加载异常连带卸载编辑表单。

### Trigger

长段落、超长代码、长列表/表格、延迟图片、Mermaid/公式；手机横竖屏切换；同时打开多份未保存文章；新窗口或全屏被拒绝；退出登录、原编辑页关闭后刷新放映页；按需加载的放映资源不可用。

### Root Cause

仅按字符数/标题分割无法证明内容适合当前视口；截断 HTML 会破坏内联格式；纯 `overflow:hidden` 会吞掉未显示内容；复用固定跨页存储键会混用文章并持久残留正文；Portal 不隔离事件/焦点会误触底层表单；异步重排未校验取消状态会覆盖新分页结果。

### Safe Pattern

- `markdownSlides.ts` 在实际内容宽高下测量现有渲染 DOM，用 DOM Range 保留内联结构；优先完整块、条目、代码行和表格行续页。仅不可拆分内容缩放，原尺寸内容必须可通过“展开本页”访问，不能仅隐藏溢出。
- 代码围栏、块公式、注释内部的标题或 `<!-- slide -->` 不得作为章节边界；保留源码行映射。复制分片代码只复制本页代码，明确标注，保留全部空格和换行。
- 图片、字体、主题和尺寸变化需重新测量；以内容块/分片锚点保持位置，旧任务取消后不得提交页码或 DOM 测量结果。长块分页定期让出主线程，关闭始终可操作。
- `markdownSlidesSession.ts` 只在内存保留快照；消息核验 origin、source 和随机 ID。正文不得写入 URL 或浏览器持久存储，退出/失效应撤销快照。预览入口只能使用实际传入的（可能已脱敏）Markdown。
- 当前页放映不卸载编辑器，隔离背景交互和快捷键，返回时恢复编辑视口；放映资源失败由独立错误边界处理，不能清空草稿或使全局页面崩溃。

### Guardrail

执行 `cd frontend && npm run test:slides` 和 `npm run build`。测试使用独立浏览器和本地构建请求拦截，不运行项目服务。检查分页后段落与代码文本完全一致、列表条目及表格行无遗漏、正文区域高度不超过屏幕、四种桌面/手机/横屏尺寸下操作可达；验证多窗口隔离、刷新、退出登录、PWA/弹窗/全屏降级、失败资源和显式详情面板。真实 iOS PWA 的系统全屏限制仍需在设备上手工确认；任何不支持全屏的场景必须保留当前页放映与退出按钮。

## Markdown 编辑与预览切换不得丢失当前位置

### Symptom

长 Markdown 在可信知识或待办编辑器中切换“Markdown 预览”后回到顶部，切回编辑时光标和滚动位置丢失。

### Trigger

将光标置于长文档中间或末尾，再通过按钮或 `Ctrl/⌘ + \\` 在编辑和预览之间切换。

### Root Cause

两种模式条件渲染，切换会卸载 textarea；若未在卸载前保存选区和滚动位置，重新挂载的受控 textarea 会回到浏览器默认位置。

### Safe Pattern

`useMarkdownEditorPreview` 必须作为可信知识和待办共用的状态流程，通过 `MarkdownImageTextarea` 的 imperative handle 保存并恢复 `selectionStart`、`selectionEnd`、`scrollTop` 和 `scrollLeft`。切换记录时必须清除上一条记录的光标和滚动快照；同一时刻只能让一个可交互编辑器绑定该快照。恢复前还必须将 textarea 滚入外层页面或移动端 Sheet 视口。切到预览时，以保存的光标位置提取当前 Markdown 行；`MarkdownPreview` 必须为段落内的每一行及每个列表项保留独立源码行锚点，不能只定位连续图片所在段落的第一行。对未完成加载的图片，在短暂过渡期内应于 `load/error` 后重新定位，但滚轮、触摸、指针或键盘操作后必须停止自动滚动。预览中的滚动不得改写编辑快照；按钮和快捷键必须调用同一切换函数。

### Guardrail

运行 `cd frontend && npm run build`。手工在可信知识和待办中分别准备包含标题、段落、列表及代码块的长内容，将光标放在中后段，分别用按钮和快捷键连续来回切换；确认预览定位到当前内容附近、返回编辑后焦点/光标与横纵滚动位置均保留，并确认窄屏编辑 Sheet 中控件没有溢出。

## 博客工厂 AI 审阅不得无限停留在“审阅中”

### Symptom

博客工厂“审阅任务内容”在网络连接、代理或模型请求异常时持续显示“审阅中”，取消和关闭不可用，用户只能刷新浏览器再试。

### Trigger

同步审阅 POST 未返回，或浏览器刷新发生在模型仍执行期间。

### Root Cause

界面将请求 Promise 的结束作为唯一状态收敛信号，未设置前端超时、未保留可查询的任务 ID，也没有取消通道。

### Safe Pattern

审阅必须先创建后台任务并返回 job ID，随后轮询 `running/completed/failed/cancelled`。创建、轮询、取消均须有前端超时；运行中状态必须提供取消动作。任务 ID 与原始任务内容仅可保存到 `sessionStorage` 用于同标签页刷新恢复；结果仍需显式应用且不得自动保存。后端需对每个任务设置总时限、记录不含正文的诊断信息，并在取消时终止 Codex 子进程。

### Guardrail

运行 `cd backend && python -m unittest tests.test_blog_review tests.test_blog_review_jobs`，并执行 `cd frontend && npm run build`。手工验证：启动审阅后刷新并重新打开相同任务可恢复；点击取消后可立即重新审阅；模拟任务失败或超时后显示错误且“开始审阅”可点击；深浅主题和移动端的取消、重试、应用建议按钮均可达。

## 博客工厂 AI 增强刷新后不得丢失执行结果

### Symptom

博客工厂 AI 增强在生成完整 Markdown 时刷新页面，浏览器中断长请求，重新打开增强窗口后无法取得已在服务端继续执行的结果。

### Trigger

点击“生成增强内容”后，在 Codex 或配置模型尚未返回时刷新浏览器，或关闭并重新打开同一份未改动的任务。

### Root Cause

增强使用同步 `/enhance` 请求，并把 Promise 与结果仅保留在 React 组件状态中，缺少可查询任务 ID、终态快照与恢复轮询机制。

### Safe Pattern

增强必须先创建后台任务并返回 job ID，随后轮询 `running/completed/failed/cancelled`；任务 ID 和原始任务内容仅保存于 `sessionStorage`，并且只可在重新打开内容完全相同的任务时恢复。运行中必须提供取消入口，完成结果只允许显式“确认回填”，不得自动保存。后端任务应设置总超时，且任务查询必须按当前用户隔离。

### Guardrail

运行 `cd backend && python -m unittest tests.test_blog_enhancement tests.test_blog_enhancement_jobs` 和 `cd frontend && npm run build`。手工验证：启动增强后刷新并重新打开相同任务可恢复；修改任务内容后不得恢复旧任务；取消后可以立即重新增强；失败或超时后可重试，并确认深浅主题、桌面和移动端的取消、重试与确认回填操作均可达。

## 博客工厂 AI 结果不得跨任务回填

### Symptom

任务 A 的 AI 增强或 AI 审阅仍在后台执行时切换到任务 B，结果完成后在 B 的弹窗中显示，并可能覆盖 B 的未保存任务内容。

### Trigger

对任务 A 发起增强或审阅，在结果返回前切换详情到任务 B；或者对 A 完成后的结果切换任务，再返回/应用结果。

### Root Cause

AI 组件实例、运行中 job ID 和 `sessionStorage` 键未绑定博客工厂任务 ID。任务选择变化后，组件使用新任务的 props 和回填闭包继续处理旧任务结果。

### Safe Pattern

增强和审阅组件必须以当前任务 ID 作为 React key，并以任务 ID 分隔会话恢复键；切换任务只能卸载当前弹窗，不能取消既有后台任务。回填或应用建议时，父级必须同时核验目标任务 ID 与发起时的任务内容快照；任一不符则保留结果但拒绝覆盖。不同任务允许各自存在运行中的后台任务。

### Guardrail

手工验证：对 A 发起增强后切换 B，B 可立即发起另一个增强；回到 A 后只能看到 A 的结果，确认回填仅修改 A。对审阅重复同一流程，应用建议仅修改 A。任务运行期间手动编辑原任务内容后，增强回填和审阅应用均须拒绝。刷新后分别打开 A、B，均只能恢复各自任务。运行 `cd frontend && npm run build`。

## Shared Baseline: Oracle Bind Isolation

All Oracle executions must receive only bind names present in that statement's SQL text. In multi-step repository flows, keep row-lock/read, update, count, and vector-query parameter dictionaries and `setinputsizes()` calls separate; do not let business-field binds or CLOB declarations leak into a preceding `SELECT ... FOR UPDATE` or summary query. Add or retain a regression test whenever dynamic SQL bindings change. Module-specific `DPY-4008` incidents below document concrete triggers and guardrails.

## 列表缓存不能阻止后台读取最新服务端结果

### Symptom

同一账号在桌面端和 PWA 使用相同筛选条件时，桌面端显示最新匹配记录，PWA 却显示此前缓存的 0 条或旧数量；重新打开 PWA 仍不更新。

### Trigger

某设备在 `localStorage` 中保存了某个列表查询路径的 GET 缓存，随后另一设备新增、更新或处理了匹配记录。

### Root Cause

列表加载 effect 将缓存命中视为最终结果并提前 `return`，从而跳过网络请求。缓存按设备和 API key 保存，本机写入时的失效不会传播到另一台设备。

### Safe Pattern

对会跨设备变动的列表，始终先渲染 `readCached*()` 返回的数据以缩短首屏时间，再继续执行对应 `fetch*()` 并在成功后用最新结果更新 UI 和缓存。缓存存在时不得显示阻塞加载态；请求失败时保留缓存。后台同步不得关闭详情/弹窗或覆写未保存草稿。博客工厂另保留不改变当前筛选和页码的 `刷新列表` 手工兜底。

### Guardrail

在 PWA 先以“Alfred + 已处理”等组合得到并缓存 0 条，再在另一设备创建或更新为匹配记录。重新进入该 PWA 页面应先显示缓存、随后自动更新为服务端结果；断网时仍显示缓存。检查知识库、知识加工、博客工厂、待办、个人机密、当前记录、英语素材、历史查询和 AI 用量，并在博客工厂打开编辑/发布弹窗后触发后台同步，确认弹窗、复制内容和未保存草稿均保持。另在总览缓存旧用量后产生新采样，重新进入总览应让 LLM 电池自动更新到与 AI 用量页相同的剩余额度百分比，无需手工刷新。运行 `cd frontend && npm run build`。

## 生图提示词预览必须跟随当前文章与摘要

### Symptom

任务详情更新文章标题或保存摘要后，生图提示词中的“标题”与“文章核心讲什么”仍显示旧问题快照或旧的自动提炼内容。

### Trigger

保存带一级标题的文章、更新文章标题或摘要，然后打开内容辅助的生图提示词预览。

### Root Cause

提示词函数调用把问题快照作为标题，并基于提示词输入/任务内容重新生成摘要，没有引用当前文章标题、当前摘要及已保存文章正文。

### Safe Pattern

`BlogFactoryRecords` 必须以 `publishTitle` 作为提示词标题、以 `editDraft.assistSummary` 作为优先核心内容、以 `selectedItem.article_markdown` 作为优先分析正文；临时输入框只覆盖正文来源。来源变化可以重算预览，但不可自动覆盖 `cover_prompt_snapshot`。

### Guardrail

保存一篇有 H1 的文章并保存摘要，确认预览中的标题和核心内容分别同步更新；修改临时输入正文后，标题和摘要仍保持当前文章/摘要。未点击保存提示词时导出仍保留旧快照。运行 `cd frontend && npm run build`。

## 博客工厂增强 HTML 必须只展示已保存生图提示词

### Symptom

增强美化导出无法携带确认过的生图提示词，或误把当前设备尚未保存的临时提示词、模板配置带入 HTML。

### Trigger

用户在内容辅助生成生图提示词、保存后导出，或在未保存提示词时导出同一任务。

### Root Cause

原生图提示词仅是浏览器基于本地配置即时计算的值，没有任务级持久化字段，导出无法区分临时预览和用户确认版本。

### Safe Pattern

`AI_BLOG_FACTORY.cover_prompt_snapshot` 使用 CLOB 保存已确认提示词；`BlogFactoryUpdate`、行映射、前端类型及增强导出均须传递该字段。只有点击 `保存提示词` 成功后的快照才可传入导出，HTML 使用独立 `data-tk-export-cover-prompt` 标记和复制按钮，正文复制必须移除该区块。

### Guardrail

生成后不保存即导出，不应出现提示词；点击保存后重新导出，应显示提示词与 `复制生图提示词`，且该按钮只复制提示词。修改本地模板或临时输入但不保存后再次导出，仍应保留原已保存快照。运行 `cd backend && python -m unittest tests.test_blog_factory_bindings` 与 `cd frontend && npm run build`。

## 博客工厂增强 HTML 必须只展示已保存摘要

### Symptom

“复制增强美化”下载的 HTML 没有摘要，或将尚未保存的摘要草稿带入导出；加入摘要后，“复制正文”又意外包含摘要文本。

### Trigger

对带有或不带有已保存 `assist_summary` 的博客工厂文章执行增强美化复制，并在下载后的 HTML 中点击复制按钮。

### Root Cause

增强 HTML 生成器原先只接收 Markdown 和标题，没有摘要输入或独立的摘要 DOM 标记，导致无法提供精准复制，也无法将正文复制范围与摘要分离。

### Safe Pattern

任务详情与已保存文章两条增强美化导出链路都必须把 `selectedBlogFactoryItem.assist_summary` 作为 `copyMarkdownAsEnhancedRichText()` 的 `summary` 选项传入。独立 HTML 在标题后、无标题时正文前插入带 `data-tk-export-summary` 的摘要卡片，并只在该内容存在时显示 `复制摘要`。`复制正文` 克隆文章时必须移除摘要卡片和代码块复制按钮。

### Guardrail

分别导出带已保存摘要、只有未保存摘要草稿、无摘要的文章。第一种应显示摘要及三个按钮，`复制摘要` 只复制摘要，`复制正文` 不含标题、摘要或代码按钮；后两种不得显示摘要或 `复制摘要`。运行 `cd frontend && npm run build`，并执行 `node scripts/export-enhanced-html.mjs --help`。

## 博客工厂摘要默认生成与换一条候选

### Symptom

博客工厂任务的内容辅助初始为空，用户必须先点击提取；再次点击仍得到同一句摘要，无法快速选择另一种表述。

### Trigger

打开没有已保存 `assist_summary` 的任务详情，或在当前摘要存在时点击摘要生成操作。

### Root Cause

`buildBlogFactoryTaskSummary()` 为确定性单结果函数，界面未在选择任务后填入默认候选，按钮每次只回填同一结果。

### Safe Pattern

使用 `buildBlogFactoryTaskSummaryCandidates()` 生成去重候选。任务切换后，仅在服务端摘要为空且摘要输入框尚为空时填入首个候选，绝不自动保存或覆盖用户已有输入；`换一条摘要` 必须选择与当前文本不同的下一个候选。没有第二个有效候选时禁用替换操作。

### Guardrail

打开包含至少两句有效内容的任务，摘要框应立即显示默认候选；连续点击 `换一条摘要` 应在不同候选间轮换。手工编辑、保存摘要、切换 PWA 前后台及后台列表同步后，现有摘要均不得被自动覆盖。对单句短内容，替换按钮应不可用。运行 `cd frontend && npm run build`。

## 英语素材详情必须在 PWA 回收后恢复到可复制状态

### Symptom

手机 PWA 从英语素材详情复制标题、切换到其它应用粘贴后，若系统回收后台 WebView，返回应用只显示英语素材列表，用户必须再次打开同一条详情才能复制翻译或脚本。

### Trigger

英语素材详情弹窗打开时，iOS 或 Android 回收后台 PWA 进程，随后通过应用图标或系统任务恢复。

### Root Cause

React state 会随 WebView 回收而丢失。原先 `trustedKnowledge.uiState.v2` 仅保存英语素材的 `selectedId`，没有保存详情打开状态；列表恢复后也不会主动读取该条详情。Service Worker 只能缓存应用壳和静态资源，不能保留 React 内存状态。

### Safe Pattern

`StoredUiState.englishMaterials` 必须同时保存 `selectedId` 和 `detailOpen`。`handleSelectEnglishMaterial()` 要在 state 更新前同步写入详情会话和 `english_material_id` URL 参数；启动时优先用 `readCachedEnglishMaterial()` 显示缓存详情，并在后台调用 `getEnglishMaterial()` 刷新。关闭详情或离开英语素材模块时必须清除 URL 参数。

### Guardrail

在手机宽度打开任一英语素材详情，依次点击“复制标题”、切到其它应用、模拟刷新或关闭后重新打开 PWA。应直接回到同一详情，缓存存在时“复制翻译”和“复制脚本”无需等待即可操作；断网时仍可显示缓存详情，联网后内容会后台更新。关闭详情后刷新应只停留在列表。检查深浅主题，并运行 `cd frontend && npm run build`。

## PWA 应用壳不能因慢网络无限阻塞启动

### Symptom

已安装的 PWA 从后台恢复或重新打开时，静态“加载中...”页面在网络可用但响应较慢的情况下停留超过一秒。

### Trigger

Service Worker 的 HTML `networkFirst()` 请求没有失败、但首字节迟迟未返回；设备已经具有可用的应用壳缓存。

### Root Cause

纯网络优先策略只会在请求失败后读取 Cache Storage，慢网络不会触发失败分支，因此错过了本可立即使用的缓存壳。

### Safe Pattern

`frontend/public/sw.js:networkFirst()` 必须在 `HTML_NETWORK_TIMEOUT_MS`（当前 450ms）后优先返回已缓存的同请求或 `/index.html` 回退壳，同时让未完成的网络请求继续写入缓存。缓存不存在时仍必须等待网络结果，不能把首次访问误判为离线。

### Guardrail

在已加载过一次 PWA 的移动设备上使用网络限速，重新打开应用应在约 450ms 后进入缓存壳；恢复正常网络后再次打开应获取新壳并更新缓存。清除站点缓存后首次访问仍须正常等待并完整加载。运行 `cd frontend && npm run build`。

## DeepSeek AI 审阅必须保持 JSON 契约与安全替换约束

### Symptom

博客工厂以 DeepSeek 审阅 `database security` 等内容时，无论是否选择 Skill，均提示“AI 审阅内容不符合预期格式，请重试”。

### Trigger

DeepSeek 返回可解析 JSON，但使用 `major`、`logic` 等英文枚举值，或将响应包在 `result` / `review` 对象内。

### Root Cause

`backend/app/repositories/blog_review.py` 将模型 JSON 直接交给使用中文 Literal 枚举的 `BlogFactoryReviewResult` 校验；任何等价但未逐字匹配的标签都会被统一包装为格式错误。Skill 只改变审阅侧重点，无法改变此校验链路。

### Safe Pattern

对 DeepSeek 调用 `response_format={"type": "json_object"}`，并仅在 `blog_review._normalize_review_result()` 中将已知等价标签及单层包装转换为契约值。只有 `before` 在原文中恰好出现一次且 `after` 非空的建议才能保留；不得为满足格式而编造替换建议或放宽唯一定位要求。

### Guardrail

运行 `cd backend && python -m unittest tests.test_blog_review`。`test_normalizes_deepseek_style_english_labels_and_issue_wrapper` 必须通过，且 `test_drops_non_unique_replacements_and_returns_a_valid_no_issue_result` 必须继续拒绝不安全替换。

## Web Codex 任务不能等待终端审批

### Symptom

浏览器发起的 AI 编程任务长时间显示运行中，用户无法得知任务是否在等待 SQLcl、服务控制或其他命令的交互确认，最终可能只看到超时。

### Trigger

后端以非交互 `codex exec` 启动任务，stdin 在写入初始 prompt 后关闭，而 Codex 或子命令尝试请求人工审批/输入。

### Root Cause

浏览器任务没有终端 TTY，也没有把 Codex 审批协议桥接为前端确认操作；若允许任务尝试高风险外部命令，用户无法回答确认提示。

### Safe Pattern

`backend/app/api/codex.py:_build_prompt()` 必须明确禁止 Web Codex 直接执行 SQLcl/数据库、服务控制、Git 发布推送和需要确认的命令，并要求报告命令与前置条件。`CodexJobState.last_activity_at` 与 `last_event` 必须随 stdout/stderr 事件更新，前端在 60 秒无活动时显示可终止的风险提示。不要为消除卡住而使用绕过审批和沙箱的参数。

## 知识加工不能继承 AI 编程的超长等待

### Symptom

知识加工页长期只显示“模型正在按所选 Skill 加工”，用户不能取消，也无法区分正常生成、外部等待和卡住；配置其他模型时，任务级等待还可能超过网络请求的单次 socket 超时。

### Trigger

Codex 子进程或 OpenAI 兼容模型迟迟不返回最终结果，或 Skill 指令过长使首次响应明显延迟。

### Root Cause

异步任务复用了 AI 编程的 900 秒预算，前端忽略了任务快照已有的活动字段；其他模型调用通过线程包装阻塞 HTTP，原先没有以任务总时限包裹。

### Safe Pattern

`output_mode="final"` 的知识加工任务必须使用 `TRUSTED_KNOWLEDGE_KNOWLEDGE_PROCESSING_TIMEOUT_SECONDS`（默认 180 秒），前端应显示已等待时间、最近活动和 60 秒无活动警示，并始终提供 `cancelCodexJob()` 取消入口。所选 Skill 注入必须传入 `knowledge_processing_skill_char_budget` 总预算；其他模型调用要由 `asyncio.wait_for()` 使用同一任务时限包裹。

### Guardrail

运行 `cd backend && python -m unittest tests.test_codex_jobs`，其中 `test_final_output_jobs_use_the_short_knowledge_processing_timeout` 与 `test_other_model_processing_job_stops_at_the_job_timeout` 必须通过；运行 `cd frontend && npm run build`，在桌面和手机宽度分别确认生成、60 秒无活动提示、取消、超时/失败和完成状态均可达且不被裁切。

### Guardrail

运行 `python -m unittest tests.test_codex_jobs`，确认审批事件会呈现“Web 任务无法响应交互确认”的提示；检查 AI 编程页面在无新活动 60 秒后显示警告和“终止当前任务”按钮。验证桌面/移动与深浅主题，并运行 `cd frontend && npm run build`。

## Skill 删除必须使用应用内确认弹窗

### Symptom

在 Skill 管理中删除用户自建 Skill 时，浏览器显示原生系统确认框，外观和交互与应用不一致。

### Trigger

选中一个当前用户可删除的 Skill，并点击详情区的“删除 Skill”。

### Root Cause

`frontend/src/App.tsx:handleDeleteSelectedSkill()` 直接调用了 `window.confirm()`，绕过了其他模块共用的 `AppConfirmDialog`。

### Safe Pattern

删除动作先把目标保存到独立的删除目标 state，再用 `AppConfirmDialog` 请求确认；只有确认回调才能调用删除 API。删除进行中必须禁用关闭和重复提交。

### Guardrail

在 Skill 管理选择可删除 Skill 后点击删除，确认不出现浏览器原生对话框，而是显示“确认删除 Skill”应用内弹窗；取消不发请求，确认后列表和已选 Skill 均更新。分别检查桌面/移动宽度及深色/浅色主题，并运行 `cd frontend && npm run build`。

## SKILL.md 字符统计必须匹配调用截断规则

### Symptom

用户在 Skill 管理中编辑或新建 `SKILL.md` 时不知道 AI 只会使用前 6,000 个字符，导致末尾规则保存后未生效。

### Trigger

在 `SKILL.md` 编辑器或新建自定义 Skill 内容输入框中输入接近或超过 6,000 个 Unicode 字符。

### Root Cause

后端 `get_prompt_skills()` 使用 Python `skill_markdown[:6000]` 截断提示词，但前端此前没有显示对应的实时长度和截断状态。

### Safe Pattern

`frontend/src/App.tsx:SkillPromptCharacterNotice` 必须通过 `Array.from(content).length` 统计 Unicode 码位，不能用 JavaScript `content.length`；超过限制只警告、不阻止保存。统计仅适用于 `SKILL.md`，其它 Skill 文件不应误标为调用内容。

### Guardrail

分别在新建输入框和已选 `SKILL.md` 文件编辑器输入 5,999、6,000、6,001 个字符，确认前两者显示剩余字符，后者显示“调用时仅使用前 6,000 字符”，且三种内容均可保存。验证中英文、换行和 emoji 输入，检查桌面/移动及深浅主题，并运行 `cd frontend && npm run build`。

## 三个 AI 模块的 Skill 选择范围必须一致

### Symptom

知识加工、英语素材 AI 生成和 AI 问数显示的 Skill 范围或选择交互不一致，或默认直接暴露其他用户共享的 Skill。

### Trigger

在任一模块打开“选择 Skill”，并切换“全部 Skill”；随后取消勾选或切换到另一个 AI 模块。

### Root Cause

三个模块曾复用一个全局 `scope=callable` 的列表请求，但各自维护独立的下拉框、卡片选择与筛选逻辑，导致范围和后续修改难以同步。

### Safe Pattern

三个模块都必须复用 `frontend/src/App.tsx:SkillSelector`。默认请求 `scope=owned` 且 `enabled=true`；只有用户主动勾选“全部 Skill”才请求 `scope=callable`。两个范围分别缓存；切换期间不得清空当前卡片或以整块 loading 替换内容，只能在选择器内部显示轻量状态。回到默认范围后，所选 ID 必须限定为本次 `owned` 响应中的项目。

### Guardrail

分别在知识加工、英语素材 AI 生成和 AI 问数验证：初始只显示自己的启用 Skill；勾选“全部 Skill”才出现当前用户有权限调用的共享 Skill；取消勾选会移除已选共享 Skill。首次切换仅显示选择器内的轻量 loading，现有卡片与模块其它按钮不应塌缩或位移；重复切换应命中缓存。知识加工仍最多选择一个，AI 问数仍最多选择 8 个。检查桌面/移动和深浅主题，并运行 `cd frontend && npm run build`。

## AI 编程终态任务必须都可手工清理展示

### Symptom

AI 编程任务失败或由用户终止后，错误信息和输出持续显示，只有提交新任务后才会从页面中消失。

### Trigger

最近一条 `AiCodingMessage` 的状态为 `failed` 或 `cancelled`，且任务未生成完整的 `response`。

### Root Cause

`handleClearCodexMessageDisplay()` 曾只接受带 `response` 的完成任务；失败和终止卡片也没有触发该处理器的按钮，导致已存在的 `isDisplayCleared` 持久化状态无法用于这些终态。

### Safe Pattern

所有不再运行的 AI 编程任务卡片都应提供同一类手工清理操作，并仅把对应消息标为 `isDisplayCleared`；不得删除任务记录或改变后端 job 状态。

### Guardrail

在 AI 编程页面分别构造无 `response` 的 `failed` 与 `cancelled` 最新消息，确认两者均显示“清理结果”；点击后应显示等待任务空状态，刷新页面后仍保持隐藏。运行 `cd frontend && npm run build`。

## 英语素材脚本更新不得将业务绑定传给行锁 SQL

### Symptom

编辑英语素材并同时保存脚本和序号时失败，Oracle 返回 `DPY-4008: no bind placeholder named ":sequence_no" was found in the SQL text`。

### Trigger

`PATCH /english-materials/{material_id}` 的请求同时包含 `full_script` 与 `sequence_no`。更新脚本前，仓储会读取并锁定旧脚本以决定是否标记向量待更新。

### Root Cause

`backend/app/repositories/english_materials.py:update_english_material()` 将完整更新参数字典传给 `select full_script ... for update`。锁定 SQL 只包含 `:material_id` 和可见用户绑定，不包含业务字段绑定；python-oracledb 会拒绝多余绑定。

### Safe Pattern

为锁定查询创建独立的 `lock_params` 与 `clauses`，仅包含该查询的占位符；为最终 `UPDATE` 保留包含业务字段的 `params` 和 `update_clauses`。动态 SQL 的每次执行都必须只接收该 SQL 文本出现的绑定参数。

### Guardrail

运行 `python -m pytest backend/tests/test_english_materials.py`。`test_update_with_script_uses_only_lock_query_bind_parameters` 必须验证锁定查询不接收 `sequence_no`，而更新 SQL 仍正确接收该字段。

## Oracle 更新流程的每条 SQL 必须使用独立且精确的绑定参数

### Symptom

博客工厂编辑已有任务时保存失败，Oracle 返回 `DPY-4008: no bind placeholder named ":task_content" was found in the SQL text`。

### Trigger

`PATCH /blog-factory/{item_id}` 同时更新 `task_content` 与任意其它可编辑字段。为比较旧正文并标记向量待更新，仓储会先执行 `select task_content ... for update`。

### Root Cause

`backend/app/repositories/blog_factory.py:update_blog_factory_item()` 将包含更新业务字段的 `params` 直接传给行锁 SQL；该 SQL 只有 `:item_id` 和可见用户占位符，并不包含 `:task_content` 或其它更新字段。python-oracledb 会拒绝多余绑定。

### Safe Pattern

动态更新流程中，每次 `execute()` 均建立或使用仅包含该 SQL 文本所需占位符的参数字典。行锁查询使用 `lock_params` / `lock_clauses`，最终 `UPDATE` 使用包含业务字段的 `params` / `update_clauses`；计数、摘要和向量查询也遵循同一规则。不要为方便而复用跨语句的完整参数字典。

### Guardrail

运行 `python -m pytest backend/tests/test_blog_factory_bindings.py`。`test_update_with_task_content_uses_only_lock_query_bind_parameters` 必须验证锁定查询不接收 `task_content` 或其它业务字段，而最终更新仍接收它们。

## 英语素材迁移后 identity 必须越过已有 ID

### Symptom

新增英语素材失败，Oracle 返回 `ORA-00001`，并指出 `T_ENGLISH.ENGLISH_ID` 的已有值（例如 `1`）重复。

### Trigger

将带有显式 `ENGLISH_ID` 的历史英语素材迁入 `T_ENGLISH` 后，identity 生成器仍从迁移前的低值开始分配新 ID。

### Root Cause

`ENGLISH_ID` 定义为 `GENERATED BY DEFAULT AS IDENTITY`，允许迁移保留原 ID；但 Oracle 不会因显式插入而自动推进 identity 的下一值。

### Safe Pattern

在 `ensure_user_schema_for_connection()` 中，对 `T_ENGLISH.ENGLISH_ID` 确认为 identity 列后执行 `ALTER TABLE ... MODIFY ... START WITH LIMIT VALUE`，让下一个默认值大于表内最大 ID。不得用 `MAX(id) + 1` 在应用插入 SQL 中自行分配主键。

### Guardrail

运行 `python -m pytest backend/tests/test_english_materials.py`。`test_identity_migration_advances_past_explicitly_migrated_ids` 必须验证 startup migration 包含 `START WITH LIMIT VALUE`，并确认非 identity 列不会执行该 DDL。

## 近似检索绑定参数不得泄漏到统计 SQL

### Symptom

历史查询执行近似搜索时失败，并显示：`DPY-4008: no bind placeholder named ":semantic_query" was found in the SQL text`。

### Trigger

在 History Explorer 提交 `semantic_query`；`list_history()` 会先执行总数和日期摘要 SQL，再执行包含 `vector_embedding(... :semantic_query ...)` 的结果 SQL。

### Root Cause

`backend/app/repositories/history.py:list_history()` 将 `semantic_query` 放进了所有筛选 SQL 共用的参数字典，但计数与摘要 SQL 只需要相同的过滤条件，并不包含该占位符。python-oracledb 会拒绝多余绑定。

### Safe Pattern

让通用筛选参数只包含实际出现在 `where_sql` 中的占位符；仅在构造并执行含 `vector_embedding(BGE_BASE using :semantic_query as data)` 的 `list_sql` 时，向 `list_params` 追加 `semantic_query`。

### Guardrail

运行 `python -m pytest backend/tests/test_history.py`。测试必须验证近似搜索的计数和摘要 SQL 不接收 `semantic_query`，而结果 SQL 会接收它。

## Markdown 词内下划线不得误渲染为斜体

### Symptom

Markdown 预览、富文本复制或增强 HTML 导出会将变量名、路径和文件名中的下划线片段渲染为斜体，例如 `v_needs_update`、`my_file_name.md`。

### Trigger

正文包含被字母、数字或下划线相邻包围的单下划线；同时内容又经过 `formatInlineMarkdown()` 解析。

### Root Cause

单下划线斜体正则只排除了相邻下划线，没有识别词内边界，因此把标识符中的 `_word_` 片段误当作 Markdown 斜体标记。

### Safe Pattern

在 `frontend/src/utils/markdown.ts` 和 `scripts/export-enhanced-html.mjs` 中，单下划线斜体的起止标记都必须不紧邻 Unicode 字母、数字或下划线；独立的 `_强调_` 仍应保留。两套解析规则必须同步修改。

### Guardrail

验证 `正常 _斜体_ 内容` 输出 `<em>斜体</em>`，并确认 `v_needs_update`、`my_file_name.md`、`src_app/main.ts` 与 `中文_不应斜体_文本` 保持原文；运行 `node --check scripts/export-enhanced-html.mjs`、用这些样例导出 HTML，并运行 `cd frontend && npm run build`。

## 增强美化 Markdown 更新必须同步离线导出器

### Symptom

浏览器中的博客工厂“增强美化”预览或下载 HTML 已支持某种 Markdown 表现，但用户下载到 Mac 后通过 `scripts/export-enhanced-html.mjs` 导出的离线 HTML 显示不一致。

### Trigger

修改 `frontend/src/utils/markdown.ts` 的 `markdownToHtml()`、`inlineEnhancedClipboardStyles()`、URL 清理或占位符清理行为，却未同步离线脚本。

### Root Cause

离线导出器为支持本地图片转 base64，保留了一份独立的异步 Markdown 渲染实现；它不会自动复用前端函数。

### Safe Pattern

每次变更增强美化渲染能力时，同步更新 `scripts/export-enhanced-html.mjs` 的 Markdown 解析、增强内联样式和清理规则；图片读取可保持 Node 专属实现，但生成的 HTML 结构与样式必须对齐。

### Guardrail

运行 `node --check scripts/export-enhanced-html.mjs`，并使用包含围栏代码块、`$$\\frac{a}{b}=x^2$$` 和 H4 的 Markdown 调用脚本。导出 HTML 必须保留代码前导空格、包含公式卡片样式和 `<sup>2</sup>`；前端改动后同时运行 `cd frontend && npm run build`。

## 下载的增强美化 HTML 代码块复制控件必须独立工作

### Symptom

博客工厂“增强美化”下载的独立 HTML 中，代码块复制按钮显示在代码块外，或点击后未只复制该代码块；使用“复制正文”时，功能按钮文字也被复制进正文。

### Trigger

共用 Markdown 渲染器为围栏代码块输出复制按钮，但独立 HTML 未同步注入该按钮的样式、点击处理，或正文复制未清理按钮。

### Root Cause

应用内 Markdown 预览由 React 点击委托和 `.markdown-preview` 范围 CSS 驱动；下载的 HTML 不加载应用样式或 React 事件处理器，却复用了相同的代码块标记。

### Safe Pattern

独立 HTML 必须为 `[data-copy-code-block]` 注入内联定位样式，并在用户点击时仅读取同一 `[data-code-block]` 下的 `code.textContent` 后执行纯文本复制及降级处理。复制正文前，应从文章克隆中移除所有 `[data-copy-code-block]`。

### Guardrail

生成含两个围栏代码块的增强美化下载 HTML。确认两个 `复制` 均位于各自代码块右上角，点击后仅得到对应源代码（保留换行和缩进），并确认“复制正文”的纯文本和富文本都不含 `复制` 按钮文字；运行 `cd frontend && npm run build`。

## Mermaid 图表与语法高亮必须保持源码回退和离线导出

### Symptom

` ```mermaid ` 在应用内预览或下载的增强 HTML 中仅显示为普通代码，或图表解析失败后吞掉原始内容；带 `bash`、`python`、`sql` 等语言标识的代码块无法区分关键字、字符串和注释。

### Trigger

用户在可信知识、知识加工、博客工厂、Todo、AI 问数或 AI 编程的 Markdown 预览中输入 Mermaid/带语言的代码围栏，或从博客工厂执行“增强美化”导出。

### Root Cause

手写 Markdown 解析器只把围栏语言写为 `language-*` CSS class，并未调用图表渲染器或语法高亮器；独立 HTML 不加载应用的 JavaScript bundle。

### Safe Pattern

`markdownToHtml()` 必须将 `mermaid` 围栏输出为带 `data-mermaid-render` 和可展开 `data-mermaid-source` 的独立块，源码始终经过 HTML 转义。`MarkdownPreview` 仅在实际存在 Mermaid 块时动态加载 Mermaid，并以 `securityLevel: "strict"`、`htmlLabels: false` 渲染；任何错误或超过 20,000 字符都回退显示源码。普通代码仅依据显式语言标识调用已注册的 Highlight.js 语言，不自动猜测。富文本复制必须使用未插入 Highlight.js span 的代码 HTML，并将 Mermaid 块异步渲染为内嵌 3 倍密度 PNG、移除复制按钮和源码折叠；PNG 必须默认按比例尽量填充 960×720 的逻辑显示区域、保留该显示宽高，并按比例应用 4,096 像素的最大边长，浏览器生成的增强 HTML 使用同一 PNG。命令行 `scripts/export-enhanced-html.mjs` 仍仅在含 Mermaid 时内嵌 runtime。

Mindmap 的 `root((标签))` 使用圆形节点；Mermaid 运行时必须保持在 12.1.0 或更高的已锁定版本。部分运行时输出会遗漏圆形节点标签的 `text-anchor="middle"`，使标签从圆心向右开始绘制；每个 Mermaid 输出路径都必须在插入 SVG 后为 `.mindmap-node` 内含 `circle.basic` 的 `.label text` 补齐该属性。不得以应用 CSS 缩放 SVG 或仅扩大圆形作为替代，因为预览、富文本 PNG、独立 HTML 与 Office 导出均依赖同一运行时输出。

### Guardrail

运行 `node --check scripts/export-enhanced-html.mjs` 和 `cd frontend && npm run build`。手工确认深浅主题与手机宽度下：有效 Mermaid 显示 SVG、无效 Mermaid 显示错误和“查看 Mermaid 源码”、复制源码正确；Bash/Python/SQL 关键字可见高亮。使用 `mindmap\n  root((氛围编程实战))` 及其子节点验证圆形根节点完整包住文字。将高亮代码粘贴至第三方编辑器，空格和缩进必须与源码一致。复制含 Mermaid 的富文本、或打开浏览器生成的增强 HTML 后，第三方编辑器应得到 PNG 图，而不包含复制按钮、折叠源码或 Mermaid runtime。

## Markdown 代码块不得在占位符清理时丢失缩进

### Symptom

Markdown 预览或 MetaWeblog HTML 转换中的围栏代码块失去 Python、YAML 等代码的前导缩进，嵌套层级难以辨认。

### Trigger

正文经过 `removeLeakedMarkdownCodePlaceholders()` 或后端 `remove_leaked_markdown_code_placeholders()` 后再渲染或发布。

### Root Cause

占位符清理在替换内部 `@@CODE...@@` 标记后，对整篇 Markdown 执行了连续空格压缩，连代码块中有语义的前导空格也被压成一个空格。

### Safe Pattern

仅替换占位符本身及其相邻的无效空白；不得对完整 Markdown 作通用连续空格归一化。围栏代码块内容必须逐字符传递给 `<pre><code>`。

### Guardrail

运行 `pytest backend/tests/test_metaweblog_media.py`。其中 `test_markdown_code_blocks_keep_leading_indentation_after_placeholder_cleanup` 必须确认 8 空格与 12 空格的代码行仍在 HTML 中；前端改动后还需运行 `cd frontend && npm run build`。

## MetaWeblog 新文章超时不得自动重试

### Symptom

博客工厂发布时偶发 `The write operation timed out`，网络恢复后重新发布可能成功。

### Trigger

目标博客响应慢、上传本地图片、或 XML-RPC 请求已写出但在接收响应前超过单次请求超时。

### Root Cause

`urllib.request.urlopen()` 曾固定使用 20 秒超时，且新文章发布在客户端超时后无法确认远端是否已经创建文章。对 `metaWeblog.newPost` 自动重试会造成重复文章风险。

### Safe Pattern

通过 `TRUSTED_KNOWLEDGE_META_WEBLOG_TIMEOUT_SECONDS` 配置每次 XML-RPC 请求的超时，默认 60 秒。记录方法名、目标主机、请求/响应大小和耗时，但绝不记录账号、密码或正文。`newPost` 超时时提示结果未知并要求先确认目标博客；不得自动重试。保持现有数据库行锁，除非先引入可持久化的发布中/idempotency 状态后再拆分远程调用与数据库事务。

### Guardrail

运行 `pytest backend/tests/test_metaweblog_media.py`；模拟 `URLError(TimeoutError(...))` 时，`metaWeblog.newPost` 必须抛出 `MetaWeblogTimeoutError` 且错误文案包含“发布结果可能未知”。确认日志包含方法、主机和耗时，而没有密码或 XML-RPC 正文。

## AI 问数 Skill 卡片必须在窄视口内收缩

### Symptom

手机 PWA 展开 AI 问数的“调用 Skill”后，Skill 卡片及其长文本越过右侧面板边界。

### Trigger

在窄视口中加载名称、描述或所有者名称较长的可调用 Skill。

### Root Cause

网格子项和卡片标题的 flex 子项没有 `min-w-0` 宽度收缩约束；无空格的长文本会以固有宽度撑大卡片。

### Safe Pattern

`HistoryAskPanel` 的 Skill 网格、卡片和标题 flex 子项均保持 `min-w-0`；卡片限制为 `max-w-full` 并裁剪溢出，长描述与元信息使用 `overflow-wrap:anywhere`。移动端单列，`sm` 起再切换双列。

### Guardrail

以 320px 和 375px 宽度打开 AI 问数并展开“调用 Skill”，使用超长无空格名称、描述和所有者名称验证：所有卡片、选中图标和文本均在面板内可见；再确认 `sm` 以上宽度仍为双列且点击选中正常。

## AI 问数持久化回答必须按当前响应结构恢复

### Symptom

手机 PWA 点击 AI 问数后整页白屏，而桌面浏览器可正常打开。

### Trigger

PWA 的 localStorage 中保留了业务域、查询审计字段加入前的 AI 问数回答，随后升级到会读取 `answer.domain` 和 `answer.filters.semantic_terms` 的前端版本。

### Root Cause

`readHistoryAskResponse()` 过去只验证 `answer` 为字符串，旧响应因此被断言为当前 `HistoryAskResponse`。渲染时访问缺失的嵌套字段会抛出未捕获异常。

### Safe Pattern

更新 AI 问数响应结构时，同步升级 UI 状态存储版本或显式迁移。恢复回答前必须验证当前渲染所需的嵌套对象和业务域；不兼容的历史回答返回 `null`。渲染层仍须对外部响应的可选嵌套字段使用安全访问。

### Guardrail

在移动宽度和桌面宽度下，向 `trustedKnowledge.uiState.v2` 写入一个仅含旧字段的 `historyAsk.answer`，再进入 AI 问数：页面必须显示“等待提问”而不能白屏。并确认新版本首次启动不读取 `trustedKnowledge.uiState.v1`。

## AI Coding Release Tag Must Remain a Confirmed, Fixed-Argument Operation

### Symptom

The AI Coding release control could publish or tag without an explicit confirmation, or could pass arbitrary shell arguments to the GitHub script.

### Trigger

Open `发布并打 Tag`, submit a malformed version, omit the exact `ok` confirmation, or attempt to send extra command-like text through the release request.

### Root Cause

A release action is materially broader than normal code sync: `scripts/commit-to-github.sh --version` rewrites the Changelog, stages all changes, commits, pushes, and creates a remote tag. Passing free-form commands or trusting only the client confirmation would bypass this safety boundary.

### Safe Pattern

`/api/system/github-release` accepts only `version` matching `X.Y.Z` and `confirm == "ok"`; `system.py` invokes `bash`, the fixed script path, `--version`, and the validated version as separate process arguments. Reuse the existing GitHub-operation lock and timeout. The UI must keep the confirm button disabled until the version is valid and the input is exactly `ok`.

### Guardrail

Verify that `POST /api/system/github-release` rejects invalid versions and any confirmation other than `ok`, and that a valid request invokes only `bash scripts/commit-to-github.sh --version X.Y.Z`. In the UI, check desktop and mobile: the dialog opens with the suggested patch version, and the action remains disabled until `ok` is entered.

## Blog Factory List Titles Must Follow Edited Content Without Rewriting Source Snapshots

### Symptom

After changing a task's Markdown H1, the Blog Factory list continued to show the old source question, making it appear that the saved edit had failed.

### Trigger

Edit and save a Blog Factory task whose Markdown starts with a different H1 than its `question_snapshot`.

### Root Cause

The task editor persists `task_content`, while the list rendered only `question_snapshot`, which is intentionally retained as the immutable source-processing prompt.

### Safe Pattern

In `BlogFactoryRecords`, render list titles in this order: `article_title`, Markdown H1 from `task_content`, then the labeled `question_snapshot`. Do not overwrite the source snapshot merely to update a presentation title.

### Guardrail

Manually save a changed H1 and confirm the desktop and mobile list immediately shows it after the request succeeds. Also verify a task without an article title or H1 shows `原始问题：…`, and that publishing/source-trace data still uses the unchanged snapshot.

## Blog Factory Assist Saves Must Be Independent and Report on Their Buttons

### Symptom

Saving a manually edited summary or cover image could fail when unrelated task snapshots were empty. Chinese summaries could also exceed an Oracle 100-byte column despite meeting the UI's 100-character limit; a save on either button could also temporarily restyle or disable the other button.

### Trigger

Edit the assist summary to more than roughly 33 Chinese characters, or upload, replace, or remove a cover image on a task with an empty task body, question snapshot, or answer snapshot, then use either save action in `BlogFactoryRecords`.

### Root Cause

Both buttons invoked the full-task `onSaveItem()` path, which validates all task fields before it makes a request. The `assist_summary varchar2(100)` Oracle migration used byte semantics while the UI/API use a 100-character limit. The buttons also rendered their transient labels and disabled state from the shared `isItemSaving` flag; concurrent partial-update responses could overwrite each other's local field.

### Safe Pattern

In `frontend/src/App.tsx`, route assist saves through `handleSaveBlogFactoryAssistMetadata()` and submit only `assist_summary` or `cover_image_markdown`. Keep the Oracle column as `varchar2(100 char)`. `handleSaveAssist()` must retain status and timeout state per target, and each PATCH response must merge only its own metadata field into local state. Disable only the source assist action while it is in flight; full-task actions remain guarded until assist saves finish.

### Guardrail

Manually verify summary and cover saves at desktop and mobile widths in dark and light themes, including a record with a blank snapshot: each button changes only itself to `保存中`, then `已保存` or `保存失败`, without restyling the other button. Trigger both saves before either response returns and confirm both saved fields remain displayed; re-clicking the same button during its request must not issue a duplicate PATCH.

## Markdown Toolbar Formatting Must Preserve the Long-Document Viewport

### Symptom

When a user applied a Markdown toolbar action to content near the bottom of a long editor, the editor could jump back to its first line even though the selected text was restored.

### Trigger

Scroll a trusted-knowledge, Todo, merge, Blog Factory, or task-content Markdown editor away from its first line, select visible text, then apply a toolbar format action or insert an image.

### Root Cause

`MarkdownImageTextarea` restored its selection after the controlled value update but did not retain the textarea scroll offsets. Browser focus and selection restoration may reset the native textarea viewport during that update.

### Safe Pattern

Capture `scrollTop` and `scrollLeft` before changing the controlled value. On the next animation frame, focus the textarea with `preventScroll`, restore the selection, and then restore both offsets. Keep this behavior in the shared `MarkdownImageTextarea` helper so every Markdown editor receives the same protection.

### Guardrail

At desktop and mobile widths, in dark and light themes, scroll each Markdown editor to a lower section and apply heading, list, inline-code, code-block, table, comment, and image-insertion actions. The formatted text and selection must remain correct, while both the editor viewport and page viewport stay at the current section.

## Markdown Toolbar Must Toggle Without Crossing a Selected Line Boundary

### Symptom

In the trusted-knowledge and Todo editors, clicking a Markdown shortcut twice could add another wrapper instead of removing the existing one. Applying a heading to a selected line that included its terminating newline could also prefix the following line.

### Trigger

Select content, apply a heading/list/inline-code/code-block/HTML-comment shortcut, and apply the same shortcut again. For the line-boundary case, select a line including its trailing newline before applying H1, H2, or H3.

### Root Cause

`MarkdownImageTextarea` previously treated every shortcut as a one-way insertion. It also used the raw textarea selection end for line replacements; a browser selection ending immediately after `\n` was therefore treated as including the next line's start.

### Safe Pattern

In `frontend/src/App.tsx`, preserve a line selection's terminal newline outside `applyLineFormat()` replacements. For each toggleable shortcut, recognize both a selection containing the Markdown wrapper and the internal selection that the shortcut leaves between wrapper markers, then replace the full wrapper range when removing it.

### Guardrail

Manually verify in both the trusted-knowledge and Todo editors, at desktop and mobile widths:

1. Apply and reapply each heading level, each list type, inline code, code block, and HTML comment; the second action must restore the original text.
2. Select one visible line including its ending newline, apply a heading, and confirm the following line is unchanged.
3. Check dark and light themes: toolbar buttons, hover/focus indication, and disabled state must remain legible and reachable after wrapping.

## Markdown Table and Ordered-List Shortcuts Must Preserve Their Toggle Semantics

### Symptom

In the trusted-knowledge and Todo editors, clicking `表格` a second time nested another table instead of undoing the selected table. Applying `编号` to multiple lines also gave every line the `1.` marker.

### Trigger

Use `表格`, keep its automatically selected output, then click `表格` again; or select two or more non-empty lines and click `编号`.

### Root Cause

`insertTable()` treated table Markdown as ordinary selected text on every invocation, while `applyLineFormat()` reused its fixed ordered-list prefix for each line.

### Safe Pattern

In `frontend/src/App.tsx`, detect the toolbar's complete table selection (header, separator, and pipe-delimited body) before inserting a new table; convert its body’s first column back to plain lines. When applying `1. ` to multiple lines, generate the list marker from a counter that advances once per non-empty line.

### Guardrail

Manually verify in both the trusted-knowledge and Todo editors: selecting `甲` and `乙` then clicking `编号` produces `1. 甲` and `2. 乙`; click `表格` twice without changing the automatically selected output and confirm the second click restores the source lines rather than adding a nested table.

## Knowledge Factory Action Bar Must Wrap Within Its Source Panel

### Symptom

The `生成结果` button in the Knowledge Factory source-context action bar extended beyond the panel boundary on desktop browsers.

### Trigger

At the `xl` layout, the center panel can be as narrow as 440px while the execution-model and Skill controls use their desktop widths. Forcing all controls and the action button onto one line exceeds the panel's usable width.

### Root Cause

`frontend/src/App.tsx` applied `xl:flex-nowrap` and an `xl:w-auto` width override to the action bar, preventing its controls from wrapping inside the constrained center column.

### Safe Pattern

Keep action groups inside narrow grid columns as `min-w-0` wrapping flex containers. Do not force a one-line desktop layout unless the column's minimum width reserves space for every control and action. Let the heading and action bar stack when they cannot safely share a row.

### Guardrail

Verify Knowledge Factory with a selected item at desktop `xl` width and on a narrow mobile viewport: model, Skill, and `生成结果` must remain reachable, in order, and fully inside the source panel. Repeat after selecting `其他模型`.

## Knowledge Factory Other Model Must Reuse AI Ask Configuration

### Symptom

Choosing the AI Ask / other-model option in Knowledge Factory still attempted a Codex CLI call with `--model deepseek-chat`, so the separately configured OpenAI-compatible Base URL and API Key were ignored.

### Trigger

Enable an AI 问数 model configuration and select `其他模型` before generating a Knowledge Factory result.

### Root Cause

Both UI choices were resolved only to a model-name string and submitted through the Codex job endpoint, which has no access to the AI 问数 provider configuration.

### Safe Pattern

Keep one `其他模型` option and submit it with execution provider `history_ask_llm`. The backend must load the enabled AI 问数 configuration and use its Base URL, configured model name, and server-side API Key for the OpenAI-compatible request. Codex presets must remain on the `codex` provider path.

### Guardrail

Verify the Knowledge Factory request body uses `execution_provider: "history_ask_llm"` for `其他模型`, and unit-test that the provider job calls `_call_history_ask_llm` with the enabled configuration rather than spawning Codex.

## AI Usage Stable Samples Must Not Depend on Reset Timestamp Strings

### Symptom

The AI Usage sidebar expanded every recent sample as a separate row even when the visible usage values had not changed, instead of showing one folded time range with `合并 N 个采样`.

### Trigger

`v_llm_usage` returns consecutive samples with identical `used_amount`, `total_budget`, `remaining_budget`, and `budget_duration`, but `NEXT_RESET_AT` differs by timestamp precision, seconds-level drift, timezone serialization, or null/string formatting.

### Root Cause

`frontend/src/utils/appUtils.ts:collapseStableUsageSamples()` treated `next_reset_at` as part of `isSameUsageSnapshot()`. That field is used for reset display, not for deciding whether the usage snapshot changed, so harmless reset timestamp differences split otherwise stable periods.

### Safe Pattern

Keep stable-sample folding based on usage state only: `used_amount`, `total_budget`, `remaining_budget`, and `budget_duration`. The folded item may keep the newest sample's `next_reset_at` for display, but `next_reset_at` must not determine whether a stable usage period is split.

### Guardrail

When changing `collapseStableUsageSamples()` or the LLM usage API shape, verify with consecutive samples whose usage numbers are unchanged but `next_reset_at` strings differ. The result should be one folded item with `sample_count > 1` and a period spanning the first through last sample.

## Blog Factory Quick-Action Scrolling Must Follow the Current Detail Request

### Symptom

After switching Blog Factory tasks, `提取摘要` or `生图提示词` could fail to reach the content-assist area, or show the default summary view instead of the requested image-prompt view. Refreshing sometimes made the issue disappear.

### Trigger

Select one Blog Factory task and immediately select another, then use either task-content quick action while the detail request is still in flight.

### Root Cause

The original quick action used one `requestAnimationFrame()` to scroll immediately, without waiting for the selected task's asynchronous detail load and draft reset to finish. In parallel, `handleSelectBlogFactoryItem()` accepted every `getBlogFactoryItem()` response, so a slower request for a previously selected task could overwrite the current selection and invalidate the scroll target.

### Safe Pattern

Keep the queued assist target as `{ itemId, view }`. Execute its scroll only after `isDetailLoading` is false and the currently selected item still has that `itemId`; otherwise discard it. Resolve the target from the clicked button's own `[data-blog-factory-item-id]` container instead of a shared detail ref, and only cancel a scheduled scroll when a newer action or task selection increments `contentAssistScrollRequestRef`—never when clearing the queue state itself. Also increment `blogFactoryDetailRequestRef` on every task selection and apply detail results, errors, and loading completion only when their request ID is still current.

### Guardrail

Manually verify on desktop and mobile:

1. Select task A, immediately select task B, then click `提取摘要` and confirm the B content-assist card becomes visible.
2. Repeat with `生图提示词` and confirm the B prompt panel is selected.
3. Throttle the detail API or rapidly alternate A/B; a late A response must not replace B in the detail panel.

## Oracle CLOB Input Sizes Must Match the SQL Being Executed

### Trusted Knowledge Long-Answer Save and Concurrent Edit

#### Symptom

Editing a long trusted-knowledge answer could remain in the saving state for an extended period and eventually show the browser-only `Failed to fetch` error.

#### Trigger

Save a long `AI_QA_LIB.ANSWER` value, or attempt to save a record while another transaction holds a row lock on it.

#### Root Cause

`knowledge.py` left the CLOB bind type to driver inference and issued `UPDATE AI_QA_LIB` without a bounded row-lock wait. The latter permits an unbounded wait and can outlive the browser/proxy connection.

#### Safe Pattern

Call `_set_knowledge_lob_input_sizes()` immediately before each insert/update SQL that includes `:answer`. For updates, execute `SELECT ... FOR UPDATE WAIT 5` first with only the lock query binds, then bind the CLOB and issue the update. Convert `ORA-30006` to a 409 conflict. Do not automatically retry a timed-out browser write because its commit result is unknown.

#### Guardrail

Run `PYTHONPATH=backend conda run -n alfred python -m unittest backend.tests.test_knowledge`. The tests prove that CLOB input sizing appears only on an SQL statement with `:answer`, and that a visible knowledge row is locked with `WAIT 5` before its update.

### Todo CLOB Bind Isolation

#### Symptom

Todo edits failed with:

```text
Oracle rejected the todo update: DPY-4008: no bind placeholder named ":title" was found in the SQL text
```

#### Trigger

Saving an existing Todo through `PATCH /todos/{todo_id}` after the backend introduced explicit Oracle CLOB binding for Todo `title` and `content`.

This could happen even when the final `update ai_todo_items` statement was valid, because the repository first executed a row-lock query:

```sql
select id
from ai_todo_items
where id = :todo_id ...
for update wait 5
```

That lock SQL does not contain `:title` or `:content`.

#### Root Cause

`backend/app/repositories/todos.py:update_todo()` called `cursor.setinputsizes(title=..., content=...)` before executing the lock query.

With python-oracledb, input sizes configured on the cursor apply to the next execute call. If a configured bind name is absent from that SQL text, the driver rejects the statement with `DPY-4008`.

A partial earlier fix only reduced the declared fields to the payload fields. That still failed whenever the next SQL statement was the lock query and the payload included `title` or `content`.

#### Safe Pattern

For dynamic SQL, call `setinputsizes()` only immediately before the SQL statement that contains those placeholders.

For Todo updates, preserve this order:

1. Execute the lock query with only lock parameters.
2. Confirm the row exists.
3. Call `_set_todo_lob_input_sizes(cursor, values.keys())`.
4. Execute the generated `update ai_todo_items` SQL.

Do not move `_set_todo_lob_input_sizes()` above the lock query.

#### Guardrail

`backend/tests/test_todos.py` uses `FakeCursor.execute()` to raise an Oracle-like error when declared input sizes do not match the next SQL statement's placeholders.

Relevant test:

```text
PYTHONPATH=backend conda run -n alfred python -m unittest backend.tests.test_todos
```

The test `test_update_todo_binds_only_lobs_present_in_sql` must continue to prove that Todo updates bind only CLOB fields present in the generated update SQL and do not leak those declarations into the lock query.

## Personal Secrets Optional Password Must Stay Nullable End to End

### Symptom

Creating a Personal Secrets entry from `个人机密 -> 新增` failed or stayed disabled when the username or password field was empty.

### Trigger

Saving a new secret with a system name but without a username, password, or both.

### Root Cause

The frontend save guard required `personalSecretDraft.password.trim()`, the Pydantic create schema required a non-blank `password`, and the Oracle table definition kept `password_cipher` and `password_nonce` as `not null`. These layers made the field effectively required even though the UI needs to support records without credentials.

### Safe Pattern

Only `system_name` is required for Personal Secrets. Preserve the same optional contract across:

- `frontend/src/App.tsx` save enablement and handler guards.
- `frontend/src/api/personalSecrets.ts` payload normalization.
- `backend/app/schemas/personal_secrets.py` create/update validation.
- `backend/app/repositories/personal_secrets.py` table setup and encrypted field writes.

Do not use placeholder encrypted password values to satisfy a database constraint; empty passwords should be stored as `null` cipher and nonce values so `has_password` remains false.

### Guardrail

`backend/tests/test_personal_secret_schemas.py` covers missing and blank username/password values for create, password clearing for update, and the continued requirement that `system_name` cannot be blank.

## Blog Factory Send-Back Must Preserve Ownership and Avoid Reusing the Source Knowledge

### Symptom

A pending Blog Factory result sent back for reprocessing could either disappear from the wrong user's queue, overwrite the original trusted knowledge, or re-enter Knowledge Factory with the original source text instead of the current factory result.

### Trigger

Using `发回知识加工` from a Blog Factory task whose current `任务内容` has been edited or belongs to a child/visible user rather than the logged-in operator.

### Root Cause

The Blog Factory task stores both the original knowledge snapshots and the generated task content. Reusing the old source knowledge status would expose the original answer to Knowledge Factory, not the current generated result. Creating the new knowledge on the frontend would also lose the factory row's `user_id` when an admin or parent user is operating on another visible user's task.

### Safe Pattern

Keep the send-back operation in the backend transaction:

1. Lock and visibility-check the `ai_blog_factory` row.
2. Require `factory_status = '待处理'`.
3. Insert a new `ai_qa_lib` row with `blog_status = '未发布'`, `answer = task_content`, and `user_id` copied from the factory row.
4. Persist the current factory draft fields and mark the factory task as `跳过`.

Do not update the original source knowledge in place for this workflow.

### Guardrail

`backend/tests/test_conversions.py` covers `send_blog_factory_item_to_processing()` inserting into `ai_qa_lib` with the factory row's `user_id`, using the current task draft as the new knowledge answer, marking the factory task as `跳过`, and refusing non-`待处理` tasks.

## Oracle Dynamic DDL Defaults Must Escape Nested Quotes

### Symptom

Opening AI 问数业务概念 failed with `ORA-06550` / `PLS-00103` mentioning `PERSONAL`.

### Trigger

The ontology table already exists and the application attempts to add the newer `visibility` or `shared_with_json` columns.

### Root Cause

The migration used `execute immediate '...'` but embedded the default literals as single-quoted values. Oracle ended the dynamic SQL string before `PERSONAL` or `[]`.

### Safe Pattern

Within an Oracle dynamic SQL string, escape every literal quote again: use `default ''PERSONAL''` and `default ''[]''` in the PL/SQL source so the executed DDL receives `default 'PERSONAL'` and `default '[]'`.

### Guardrail

Review every `execute immediate` statement that contains text defaults. Existing-table migrations must be exercised, not just the fresh-table `create table` path.

## LLM Usage Ready Time Must Equal Reset Time

### Symptom

When the current-cycle budget was exhausted, `NEXT_CYCLE_READY` appeared one hour later than `NEXT_RESET_AT`.

### Trigger

View `LLM 使用情况` with `remaining_budget = 0` and a valid `next_reset_at` value.

### Root Cause

The frontend correctly parsed the reset value as UTC and displayed it in `Asia/Shanghai` (UTC+8), but then added an unrelated one-hour ready-time buffer.

### Safe Pattern

Treat `NEXT_RESET_AT` as the exact availability time. `getResetReadyAt()` may validate the value but must not add a delay or apply another timezone conversion.

### Guardrail

For a reset timestamp such as `2026-08-12T00:00:00Z`, verify both `NEXT_RESET_AT` and `NEXT_CYCLE_READY` render as `08-12 08:00` in Shanghai time and have the same countdown.

## Markdown Line Selection and Horizontal Rule Rendering

### Symptom

Applying the Markdown `加粗` shortcut to a whole-line selection could place the closing `**` after the newline, preventing a later toggle-off. A standalone `---` line was shown as literal text in preview and rich-copy output.

### Trigger

Select a line whose textarea selection includes its trailing newline, then click `加粗`; or preview/copy a Markdown document containing a standalone `---`, `***`, or `___` line.

### Root Cause

`applyBold()` used the unnormalized textarea selection end, unlike the line-formatting actions. The shared `markdownToHtml()` parser did not recognize Markdown thematic-break syntax, so it fell through to paragraph rendering.

### Safe Pattern

Inline-format actions that wrap a line selection must exclude a trailing newline from the replacement range and preserve that newline after the closing marker. Keep thematic-break detection in the shared `markdownToHtml()` parser, before paragraph fallback, so preview and rich-copy use identical output; style the emitted `<hr>` through `.markdown-preview hr` with theme variables.

### Guardrail

Verify that selecting `文本\n` and toggling `加粗` produces `**文本**\n`, then restores `文本\n` on a second toggle. Verify standalone `---`, `***`, and `___` each produce an `<hr />` in `markdownToHtml()` and do not affect table delimiter parsing.
# Agent 范围必须在前后端同时生效

## 症状

用户在业务模块的 Skill 选择器中看到了无关 Skill，或通过修改请求的 `skill_ids` 绕过了界面限制。

## 触发条件

在知识加工、任一 AI 问数业务域、博客审阅、英语生成或英语补全中选择 Skill，或直接提交不属于当前 Agent 的 Skill ID。

## 根因

原有 Skill 可见性只按所有者、分享和启用状态判断，没有业务 Agent 上下文。

## 安全模式

前端 `SkillSelector` 必须携带 `agentCode` 请求列表；后端调用 `get_prompt_skills` 必须传入对应 `agent_code`，由 Agent 白名单再次过滤。

## 守护测试

为每个模块验证仅显示当前 Agent 已关联的 Skill、默认 Skill 自动选中；以普通用户登录时，已分享且由管理员关联的其他用户 Skill 必须可见并可选，未分享的其他用户 Skill 必须不可见。再以 API 提交越权 Skill ID，确认它不会进入提示词或执行结果。

# Agent 选择器必须加载可调用而非仅自有的 Skill

## 症状

管理员已经为 Agent 关联并设置默认的已分享 Skill，但普通用户在业务模块看到“当前 Agent 暂无可调用 Skill”，或只能看到自己创建的 Skill。

## 触发条件

Skill 由 Alfred、管理员或另一位用户创建并开启分享；超级管理员将其关联到某个 Agent，普通用户随后打开该 Agent 对应的 Skill 选择器。

## 根因

`frontend/src/App.tsx:SkillSelector` 虽然传递了 `agentCode`，却以 `scope=owned` 请求列表。后端会先正确按 Agent 关联范围过滤，但 `owned` 会再次排除非当前用户所有的已分享 Skill。

## 安全模式

业务 Agent 的 `SkillSelector` 必须以 `enabled=true`、`scope=callable` 和 `agentCode` 请求列表。后端仍必须保留 `allowed_skill_ids()` 与 `get_prompt_skills(..., agent_code=...)` 的关联白名单校验；不得通过前端范围扩大可调用集合。

## 守护测试

配置一个已分享的外部 Skill 为 Agent 默认项后，以普通用户打开对应业务模块，确认该 Skill 显示、自动选中且可正常调用；确认同一用户不会看到未关联的已分享 Skill 或未分享的外部 Skill。再确认管理员撤销关联后，已选项会被清除。检查桌面/移动端和深浅主题，并运行 `cd frontend && npm run build`。

# Skill 连续键盘切换必须以最后一次选择为准

## 症状

在 Skill 管理左栏连续按上下方向键时，左侧高亮已移动，但右侧详情有时停留在先前的 Skill。

## 触发条件

选择一个 Skill 后，在详情请求尚未返回时连续按 `↑` 或 `↓` 切换到其它 Skill。

## 根因

`handleSelectSkill()` 曾在 `isSkillDetailLoading` 为真时直接跳过后续选择请求，造成左栏本地选中态与右侧详情状态不同步。

## 安全模式

Skill 详情加载不得因已有请求而丢弃新的用户选择。使用递增请求编号；只有编号仍等于最新请求的响应、错误和 loading 收尾操作可以写入状态，旧请求返回必须被忽略。

## 守护测试

在“我的 Skill”及“共享与系统 Skill”分别连续按 3 次 `↓`、再按 2 次 `↑`，确认每次最终高亮项与右侧元信息、文件列表一致；在网络节流下重复验证，旧响应不能覆盖最后选择。鼠标点击、输入控件内方向键、桌面/移动端与深浅主题均保持原有行为，并运行 `cd frontend && npm run build`。
# 英语素材 AI 补全请求悬挂后不能永久转圈

## 症状

英语素材选择 CLI 默认模型执行 `AI补全` 时，CLI 请求偶发长时间无响应，弹窗一直停在“补全中”，用户无法取消或得到失败结果。

## 触发条件

在英语素材新增或详情编辑的 `AI补全` 弹窗中，使用 CLI 默认模型发起补全，而 Codex CLI 在限定时间内没有返回。

## 根因

补全直接等待同步 HTTP 请求完成；浏览器、代理或 CLI 任何一层悬挂都会使前端 loading 状态无法收尾。

## 安全模式

补全须创建按当前用户和请求指纹去重的后台任务。创建成功后，前端必须保持 `isCompleting` 为真，直到轮询收到 `completed`、`failed` 或 `cancelled` 终态；不得因 POST 已返回而重新显示“生成补全建议”。轮询短暂失败时必须保留 job ID 和 sessionStorage 记录，显示重试反馈后继续轮询；仅明确的“任务不存在”（例如后端重启）才可终止并清理。服务端须在 100 秒总时限内终止任务并返回明确失败状态；同标签页刷新后可按相同完整口播稿恢复轮询。完成结果仍仅供用户确认回填，不能自动保存或改写完整口播稿。英语素材补全的 Skill 在前端和请求模型中均最多一个。

## 守护测试

模拟一个未完成的补全任务，确认创建任务后加载状态不会闪退、生成按钮不会再次可点，重复创建会返回同一任务；让首次轮询失败后确认任务 ID 仍保留并自动重试；取消后状态为 `cancelled` 并显示“AI 补全已取消”。验证两个 skill ID 会被请求模型拒绝。手工验证 CLI 默认模型下的正常完成、超时、取消和刷新后重开弹窗恢复轮询，确认桌面/移动端与深浅主题中取消和状态提示均可达；运行 `cd frontend && npm run build`。

# 英语学习卡的 Skill 区块必须稳定保存且可独立复制

## 症状

通过带 `learning-card.json` 的 Skill 补全英语素材后，默认区块没有回填、保存后丢失，或修改该 Skill 后历史学习卡内容被悄悄改变。

## 触发条件

在英语素材 `AI补全` 中选中一个学习卡模板 Skill；确认回填并保存素材，随后重新打开详情、下载学习卡或修改该 Skill 的 JSON 配置。

## 根因

将 Skill 的模板定义直接当作历史素材展示数据，或仍沿用位置型 `ext1…ext5` 字段，导致配置没有受控传递、旧记录无法复现或字段含义漂移。

## 安全模式

后端只从当前 Agent 已授权的 Skill 固定读取 `learning-card.json`，校验后将 `default` 转为 `T_ENGLISH.CARD_SECTIONS` 的原生 JSON 快照；一次补全最多允许一个带模板文件的 Skill。详情和下载仅使用保存的快照，`visible` 控制显示，`copyable` 控制非空区块的独立复制按钮。

## 守护测试

验证 `补全学习卡@Alfred` 返回 `素材类型：影视双语字幕` 快照；选择两个模板 Skill 必须返回清晰冲突提示。保存后重新读取详情和下载 HTML，确认该区块仍存在并可单独复制；修改 Skill 默认值后，既有素材保持原值，新补全才使用新值。验证桌面/移动端、深浅主题和空值/隐藏区块，并运行 `python -m pytest backend/tests/test_english_materials.py` 与 `cd frontend && npm run build`。

# Markdown LaTeX 定界符与表格命令反斜杠必须保持一致

## 症状

使用 `\(...\)` 或 `\[...\]` 的有效 LaTeX 内容在 Markdown 预览中显示为原始文本；表格中的 `$\frac{1}{2}$` 会因反斜杠被删除而渲染错误。

## 触发条件

粘贴由常见 LaTeX 工具或 AI 生成的反斜杠定界公式，或在 Markdown 表格单元格中使用带 `\frac`、`\sqrt` 等命令的行内公式。

## 根因

共用 Markdown 渲染器及离线增强 HTML 导出器只识别 `$...$`、`$$...$$`；表格拆分逻辑还把任意反斜杠都当作管道转义并删除。

## 安全模式

行内公式解析须同时支持 `$...$` 与 `\(...\)`，块公式解析须同时支持 `$$...$$` 与 `\[...\]`，且代码片段和转义定界符不得进入公式解析。表格只能把 `\|` 视为管道转义，其它反斜杠必须原样交给行内 Markdown/KaTeX 渲染。前端渲染器、幻灯片边界识别和 `scripts/export-enhanced-html.mjs` 必须同步修改。

## 守护测试

使用包含 `\(a,b,c\)`、多行及单行 `\[V=abc\]`、表格 `$\frac{1}{2}$`、表格 `\(F=2ab\)` 和行内代码定界符的 Markdown，确认预览生成对应 KaTeX、代码保持原文且无公式错误；确认 `<!-- slide -->` 位于 `\[...\]` 内时不会分页。运行 `cd frontend && npm run build`、对应 Playwright 用例，并用同一输入验证离线增强 HTML 导出。

# 可信工厂 Markdown 预览不能隐藏未保存任务草稿

## 症状

可信工厂任务详情只能通过“编辑任务内容”和保存动作在源码与渲染结果之间往返，无法使用其它 Markdown 编辑区已有的 `⌘ + \\` / `Ctrl + \\`。如果直接用编辑会话开关实现快捷切换，预览还可能回退到服务端已保存正文，让用户误以为当前修改丢失。

## 触发条件

打开一条可信工厂任务，进入编辑并修改任务正文，在尚未保存时切换到 Markdown 预览，或从默认详情预览按下 Markdown 视图快捷键。

## 根因

可信工厂原先用 `isTaskContentEditing` 同时表示编辑会话和编辑器显示状态；非编辑分支固定渲染 `selectedItem.task_content`，没有独立维护编辑 / 预览视图，也没有接入公共快捷键与编辑器视口恢复逻辑。补充快捷键后，桌面详情和 CSS 隐藏的移动端 Sheet 仍会同时挂载同一份编辑器，并共享同一个 React ref；后挂载的隐藏编辑器覆盖了可见编辑器引用，因此读取到的光标位置始终来自隐藏副本。

## 安全模式

编辑会话与显示模式必须分离。默认详情预览按快捷键时进入编辑会话；会话内预览必须渲染 `editDraft.taskContent`，不得回退到已保存记录，也不得自动保存。返回编辑器时恢复同一任务的光标、选区和滚动位置；保存成功、取消或切换任务后回到已保存预览。响应式详情不能仅依靠 CSS 隐藏另一份编辑器，桌面详情与移动端 Sheet 必须按断点互斥挂载，确保 ref 始终指向可见编辑器。编辑转预览时只允许当前可见实例滚动到源码行，并应在双帧布局稳定后定位；图片、Mermaid 或容器尺寸变化可在短暂过渡期重新定位，用户主动滚动、触摸、点击或按键后必须停止自动定位。

## 守护测试

在桌面和移动端详情中分别验证：默认预览按快捷键进入编辑；将光标放在长正文中部和末尾后切换预览，目标源码行应自动进入可见区域；修改正文后预览能看到未保存内容；图片或 Mermaid 完成布局后仍保持目标附近；再次切换恢复光标与滚动位置；用户主动滚动后页面不再被拉回；取消后恢复已保存正文；`⌘ + Enter` / `Ctrl + Enter` 仍显式保存；切换任务不会继承上一条任务的编辑视口。覆盖深浅主题，并运行 `cd frontend && npm run build`。

# `latest` 部署必须保留可验证的不可变构建版本

## 症状

容器名称只显示 `ghcr.io/...:latest`，页面也没有软件版本入口，实施人员无法确认当前运行的是哪个发布版本，前后端只更新其中一个镜像时也无法直观看出混合部署。

## 触发条件

将新的前后端镜像同时发布版本标签和 `latest`，部署机器重新拉取并创建容器，或只更新前端/后端其中一个服务后打开总览。

## 根因

镜像标签是仓库外部的可变指针，应用运行时原先没有写入版本、Git Commit 和构建时间；前端 `package.json` 与 FastAPI 的固定 `0.1.0` 也不是实际发布版本，不能用于判断当前容器来源。

## 安全模式

发布构建必须通过 `APP_VERSION`、`GIT_COMMIT`、`BUILD_TIME` 注入同一份不可变元数据，并写入前后端 OCI 标签。前端只显示编译时注入值；后端通过已认证的 `/api/system/info` 返回自身元数据、启动时间和进程运行时长。总览应分别展示前后端版本并比较原始版本值；只有两个值都是有效发布版本时才判断一致或不一致，开发模式和未知值不得伪装成正式版本。不得显示数据库地址、密钥、主机路径等内部配置。

## 守护测试

后端测试固定构建元数据与 monotonic 时间，验证版本和运行时长响应。前端使用独立总览 fixture，验证版本一致、版本不一致、Commit 截断、运行时长、`Esc`/关闭按钮，以及 320px 浅色移动端无横向溢出；运行 `python -m pytest backend/tests/test_system_release.py`、`cd frontend && npm run build` 和对应 Playwright 用例。

# 数据库初始化与升级不能继续依赖后端运行时补表

## 症状

新环境只有 Oracle 空 Schema 时应用无法正常启动；已有环境升级后可能缺少新字段，而后端各 Repository 在请求期间临时执行不同的 DDL，难以确认数据库是否完整。

## 触发条件

在新 Schema 部署容器，或发布包含表结构变化的新镜像但未先执行对应数据库升级脚本。

## 根因

基础表、补充字段、触发器、向量维护程序和种子数据过去分散在备份及运行时代码中，没有统一的版本记录、执行顺序和最终验证。

## 安全模式

所有应用自有结构统一由 `scripts/database/oracle/install.sql` 管理：不可变的顺序迁移负责表和字段，可重复脚本负责 View、Trigger、Package、Scheduler 与种子数据，`TK_SCHEMA_MIGRATIONS` 记录版本，`verify.sql` 验证最终状态。容器后端必须在启动时检查所需版本；每次结构变化新增迁移并同步验证，不得只增加 Repository 运行时 DDL。破坏性变更必须另附升级前检查和人工回滚说明。

## 守护测试

在空测试 Schema 连续执行两次安装器，确认第二次无错误、无重复种子且对象有效；模拟上一版本缺少新字段后再次执行，确认字段被补齐。运行 `backend/tests/test_database_schema.py`，并在正式部署新镜像前先执行同版本 `install.sql`。

# 缺少 BGE_BASE 时向量功能必须显式降级

## 症状

未导入 ONNX 模型的新环境点击近似检索或刷新向量后才收到 Oracle 对象不存在错误，定时任务也可能持续失败。

## 触发条件

应用 Schema 中不存在名为 `BGE_BASE`、类型为 `EMBEDDING` 的 Mining Model。

## 根因

向量 SQL 和刷新程序直接假设模型始终来自旧环境备份，没有把模型作为可选部署能力进行检测。

## 安全模式

后端通过 `USER_MINING_MODELS` 检测能力；缺少模型时语义查询和向量刷新在执行向量 SQL 前返回明确的 503，调度任务保持禁用。前端统一禁用相关入口并提示执行模型导入脚本，普通关键字查询和其它业务功能继续可用。模型文件由实施人员准备，不随仓库或镜像分发。

## 守护测试

分别模拟模型存在和缺失，验证能力接口、Repository 前置拦截和错误文案；确认缺失模型时未执行 `VECTOR_EMBEDDING` SQL。前端验证总览、历史查询、英语素材和可信工厂的语义输入与刷新按钮均禁用，覆盖桌面/移动端及深浅主题。
