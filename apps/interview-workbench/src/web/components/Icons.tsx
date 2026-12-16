// Unified 1.75px linear SVG icon set (Lucide geometry) for consistent iconography across CodeGrill.

interface IconProps {
	readonly size?: number;
	readonly className?: string;
}

const baseProps = (size: number, className?: string) => ({
	width: size,
	height: size,
	viewBox: "0 0 24 24",
	fill: "none",
	stroke: "currentColor",
	strokeWidth: 1.75,
	strokeLinecap: "round" as const,
	strokeLinejoin: "round" as const,
	className,
	"aria-hidden": true as const,
});

export function IconScan({ size = 16, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<path d="M3 7V5a2 2 0 0 1 2-2h2" />
			<path d="M17 3h2a2 2 0 0 1 2 2v2" />
			<path d="M21 17v2a2 2 0 0 1-2 2h-2" />
			<path d="M7 21H5a2 2 0 0 1-2-2v-2" />
			<circle cx="12" cy="12" r="3" />
		</svg>
	);
}

export function IconTerminal({ size = 16, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<polyline points="4 17 10 11 4 5" />
			<line x1="12" y1="19" x2="20" y2="19" />
		</svg>
	);
}

export function IconVault({ size = 16, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
			<path d="m9 12 2 2 4-4" />
		</svg>
	);
}

export function IconActivity({ size = 16, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
		</svg>
	);
}

export function IconSliders({ size = 16, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<line x1="4" y1="21" x2="4" y2="14" />
			<line x1="4" y1="10" x2="4" y2="3" />
			<line x1="12" y1="21" x2="12" y2="12" />
			<line x1="12" y1="8" x2="12" y2="3" />
			<line x1="20" y1="21" x2="20" y2="16" />
			<line x1="20" y1="12" x2="20" y2="3" />
			<line x1="2" y1="14" x2="6" y2="14" />
			<line x1="10" y1="8" x2="14" y2="8" />
			<line x1="18" y1="16" x2="22" y2="16" />
		</svg>
	);
}

export function IconSun({ size = 15, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<circle cx="12" cy="12" r="4" />
			<path d="M12 2v2" />
			<path d="M12 20v2" />
			<path d="m4.93 4.93 1.41 1.41" />
			<path d="m17.66 17.66 1.41 1.41" />
			<path d="M2 12h2" />
			<path d="M20 12h2" />
			<path d="m6.34 17.66-1.41 1.41" />
			<path d="m19.07 4.93-1.41 1.41" />
		</svg>
	);
}

export function IconMoon({ size = 15, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
		</svg>
	);
}

export function IconPlay({ size = 14, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<polygon points="6 3 20 12 6 21 6 3" />
		</svg>
	);
}

export function IconGitBranch({ size = 14, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<line x1="6" y1="3" x2="6" y2="15" />
			<circle cx="18" cy="6" r="3" />
			<circle cx="6" cy="18" r="3" />
			<path d="M18 9a9 9 0 0 1-9 9" />
		</svg>
	);
}

export function IconCheck({ size = 14, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<polyline points="20 6 9 17 4 12" />
		</svg>
	);
}

export function IconFolderOpen({ size = 16, className }: IconProps) {
	return (
		<svg {...baseProps(size, className)}>
			<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
		</svg>
	);
}
