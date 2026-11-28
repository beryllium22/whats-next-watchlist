import { ChevronRight, WifiOff } from 'lucide-react';

interface TopbarProps {
  heading: string;
  online: boolean;
}
export function Topbar({ heading, online }: TopbarProps) {
  return (
    <header className="topbar">
      <div className="breadcrumb">
        Whats Next
        <ChevronRight size={13} />
        <strong>{heading}</strong>
      </div>
      <span className={`connection ${online ? '' : 'offline'}`}>
        {online ? <span className="connection-dot" /> : <WifiOff size={14} />}{' '}
        {online ? 'Online' : 'Offline · your library is ready'}
      </span>
    </header>
  );
}
