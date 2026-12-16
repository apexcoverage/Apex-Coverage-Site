import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { requireEmployeeSession } from '@/lib/internalAuth';
import { EmployeeBar } from '@/components/agent/EmployeeBar';
import { agentReviewPreview } from '@/lib/agentPreview';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AgentLayout({ children }: { children: React.ReactNode }) {
  const session = await requireEmployeeSession(headers().get('x-apex-agent-path') || '/agent');
  return <><EmployeeBar name={session.user.name} role={session.user.role} />
    {agentReviewPreview() && <div className="bg-amber-100 px-4 py-2 text-center text-sm font-semibold text-amber-950">Test preview · Sample data only · Changes are not saved</div>}
    {children}</>;
}
