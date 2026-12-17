// Reliable in-browser local directory browser modal with Windows drive switcher, Git badges, and optional OS dialog.

import { useEffect, useState } from "react";
import { type BrowseDirectoryResponse, browseLocalDirectoryApi, pickLocalDirectory } from "../api.ts";
import { IconFolderOpen } from "./Icons.tsx";

interface FolderBrowserModalProps {
	readonly open: boolean;
	readonly initialPath: string;
	readonly onClose: () => void;
	readonly onSelectPath: (path: string) => void;
}

export function FolderBrowserModal(props: FolderBrowserModalProps) {
	const [listing, setListing] = useState<BrowseDirectoryResponse | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [filterText, setFilterText] = useState("");
	const [isCallingNative, setIsCallingNative] = useState(false);

	async function loadDir(targetDir?: string): Promise<void> {
		setLoading(true);
		setError(null);
		try {
			const res = await browseLocalDirectoryApi(targetDir);
			setListing(res);
			setFilterText("");
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}

	useEffect(() => {
		if (props.open) {
			void loadDir(props.initialPath || undefined);
		}
	}, [props.open, props.initialPath]);

	if (!props.open) return null;

	const filteredEntries = (listing?.entries ?? []).filter((item) =>
		filterText.trim() ? item.name.toLowerCase().includes(filterText.trim().toLowerCase()) : true,
	);

	async function handleTryNativePicker(): Promise<void> {
		setIsCallingNative(true);
		setError(null);
		try {
			const result = await pickLocalDirectory(listing?.currentPath ?? props.initialPath);
			if (!result.canceled && result.path) {
				props.onSelectPath(result.path);
				props.onClose();
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setIsCallingNative(false);
		}
	}

	return (
		<div
			className="modal-backdrop"
			role="dialog"
			aria-modal="true"
			aria-label="选择本地代码仓库文件夹"
			onClick={(e) => {
				if (e.target === e.currentTarget) props.onClose();
			}}
		>
			<div className="modal-card folder-modal">
				<div className="modal-header">
					<div>
						<h3 className="modal-title">选择本地代码仓库文件夹</h3>
						<p className="field-hint" style={{ margin: "2px 0 0" }}>
							单击文件夹进入下级目录，点击右下角按钮确认选中当前路径
						</p>
					</div>
					<button type="button" className="btn btn-sm btn-ghost" onClick={props.onClose}>
						关闭
					</button>
				</div>

				{/* Drive Switcher + Filter */}
				<div className="folder-modal-toolbar">
					<div className="folder-drive-pills">
						{(listing?.drives ?? []).map((drive) => {
							const active = listing?.currentPath.toUpperCase().startsWith(drive.toUpperCase());
							return (
								<button
									key={drive}
									type="button"
									className={`chip mono ${active ? "selected" : ""}`}
									onClick={() => void loadDir(drive)}
								>
									{drive}
								</button>
							);
						})}
					</div>
					<input
						type="text"
						className="input folder-filter-input"
						placeholder="筛选当前目录..."
						value={filterText}
						onChange={(e) => setFilterText(e.target.value)}
					/>
				</div>

				{/* Current Path Bar */}
				<div className="folder-path-bar">
					<button
						type="button"
						className="btn btn-sm"
						disabled={!listing?.parentPath || loading}
						onClick={() => {
							if (listing?.parentPath) void loadDir(listing.parentPath);
						}}
					>
						↑ 上一级
					</button>
					<div className="folder-current-path mono" title={listing?.currentPath ?? ""}>
						{listing?.currentPath ?? "正在读取本地目录..."}
					</div>
				</div>

				{error && <div className="alert-bar">{error}</div>}

				{/* Subdirectory List */}
				<div className="folder-list">
					{loading && <div className="empty-inline">正在加载目录列表...</div>}
					{!loading && filteredEntries.length === 0 && (
						<div className="empty-inline">当前目录下没有更多子文件夹，可直接选中当前目录</div>
					)}
					{!loading &&
						filteredEntries.map((entry) => (
							<div key={entry.path} className="folder-entry-row">
								<button
									type="button"
									className="folder-entry-open"
									onClick={() => void loadDir(entry.path)}
								>
									<IconFolderOpen size={15} className="folder-picker-icon" />
									<span className="folder-entry-name">{entry.name}</span>
									<span className="folder-entry-badges">
										{entry.isGitRepo && <span className="tag tag-emerald">Git 仓库</span>}
										{entry.hasPackageJson && <span className="tag">Node / TS</span>}
									</span>
								</button>
								<button
									type="button"
									className="btn btn-sm btn-ghost"
									onClick={() => {
										props.onSelectPath(entry.path);
										props.onClose();
									}}
								>
									选中
								</button>
							</div>
						))}
				</div>

				{/* Footer Actions */}
				<div className="modal-footer">
					<button
						type="button"
						className="btn btn-sm btn-ghost"
						disabled={isCallingNative}
						onClick={() => void handleTryNativePicker()}
						title="如果浏览器运行在本机桌面会话，也可尝试呼出 Windows 系统目录弹窗"
					>
						{isCallingNative ? "等待系统窗口..." : "呼出系统资源管理器"}
					</button>
					<div style={{ display: "flex", gap: 8 }}>
						<button type="button" className="btn" onClick={props.onClose}>
							取消
						</button>
						<button
							type="button"
							className="btn btn-primary"
							disabled={!listing?.currentPath}
							onClick={() => {
								if (listing?.currentPath) {
									props.onSelectPath(listing.currentPath);
									props.onClose();
								}
							}}
						>
							选择当前目录
						</button>
					</div>
				</div>
			</div>
		</div>
	);
}
