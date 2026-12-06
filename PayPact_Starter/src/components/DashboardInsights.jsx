import { memo, useMemo } from "react";
import { Activity, BriefcaseBusiness, CheckCircle2, CircleDollarSign, Wallet } from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis
} from "recharts";
import { AnimatedCounter } from "./animation";
import { Card, EmptyState, Skeleton } from "./ui";

const formatINR = value => new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0
}).format(Number(value) || 0);

function releasedFor(project) {
  const phases = project.phases || [];
  if (phases.length) {
    return phases.reduce((total, phase) => total + (phase.payment?.status === "RELEASED" ? Number(phase.amount) || 0 : 0), 0);
  }
  return (project.milestones || []).reduce((total, milestone) =>
    total + (milestone.status === "APPROVED" ? Number(milestone.amount) || 0 : 0), 0);
}

function DashboardInsights({ projects, isClient, earnings, loading, showChart = false }) {
  const model = useMemo(() => {
    const projectRows = projects.map(project => ({
      id: project.id,
      title: project.title || "Project",
      budget: Number(project.budget) || 0,
      released: Math.min(Number(project.budget) || 0, releasedFor(project))
    }));
    const activeProjects = projects.filter(project => project.status === "IN_PROGRESS").length;
    const totalProjectValue = projectRows.reduce((total, project) => total + project.budget, 0);
    const released = projectRows.reduce((total, project) => total + project.released, 0);
    return {
      activeProjects,
      totalProjectValue,
      released,
      remaining: Math.max(0, totalProjectValue - released),
      chartData: projectRows.slice(0, 6).map(project => ({
        name: project.title.length > 18 ? `${project.title.slice(0, 17)}…` : project.title,
        released: project.released,
        remaining: Math.max(0, project.budget - project.released)
      }))
    };
  }, [projects]);

  const cards = isClient
    ? [
      [BriefcaseBusiness, "Total project value", model.totalProjectValue, "Across your projects"],
      [CircleDollarSign, "Demo releases recorded", model.released, "Illustrative ledger entries"],
      [Wallet, "Remaining allocation", model.remaining, "Project budget not yet released"],
      [Activity, "Active projects", model.activeProjects, "Currently in progress"]
    ]
    : [
      [CircleDollarSign, "Recorded net earnings", earnings?.totals?.totalEarnings || 0, "Demo ledger, after configured fee"],
      [Wallet, "Available demo balance", earnings?.totals?.availableBalance || 0, "No bank transfer is available"],
      [Activity, "Pending approval", earnings?.totals?.pendingApproval || 0, "Awaiting client review"],
      [BriefcaseBusiness, "Active projects", model.activeProjects, "Currently in progress"]
    ];

  return (
    <section className="pp-dashboard-insights" aria-label="Workspace analytics">
      <div className="pp-dashboard-stat-grid">
        {cards.map(([Icon, label, value, note]) => (
          <Card className="pp-dashboard-stat" key={label}>
            <span className="pp-dashboard-stat-icon"><Icon size={17} /></span>
            <small>{label}</small>
            <strong>
              {loading ? <Skeleton width={112} height={25} /> : typeof value === "number" && label !== "Active projects"
                ? <AnimatedCounter value={value} format={formatINR} />
                : <AnimatedCounter value={Number(value) || 0} />}
            </strong>
            <span className="pp-dashboard-stat-note">{note}</span>
          </Card>
        ))}
      </div>

      {showChart && <Card className="pp-dashboard-chart-card">
        <div className="pp-dashboard-chart-heading">
          <div>
            <small>PROJECT ACTIVITY</small>
            <h2>Payment status by project</h2>
            <p>Project-level demo releases compared with remaining project allocation.</p>
          </div>
          <span className="pp-demo-chip"><span /> DEMO LEDGER</span>
        </div>
        {loading ? (
          <Skeleton height={250} className="pp-chart-skeleton" />
        ) : model.chartData.length ? (
          <div className="pp-chart-wrap" role="img" aria-label="Bar chart comparing demo releases and remaining allocation for each project">
            <ResponsiveContainer width="100%" height={250}>
              <BarChart data={model.chartData} margin={{ top: 8, right: 12, left: 2, bottom: 4 }} barGap={5} accessibilityLayer>
                <CartesianGrid stroke="rgba(178,190,226,.09)" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: "#9da8c4", fontSize: 10 }} axisLine={false} tickLine={false} interval={0} />
                <YAxis tick={{ fill: "#8591ad", fontSize: 9 }} axisLine={false} tickLine={false} tickFormatter={value => `₹${Number(value).toLocaleString("en-IN")}`} width={72} />
                <Tooltip
                  contentStyle={{ background: "#11182b", border: "1px solid rgba(178,190,226,.16)", borderRadius: 12, color: "#eef0ff", fontSize: 11 }}
                  formatter={value => [formatINR(value), ""]}
                  cursor={{ fill: "rgba(255,255,255,.035)" }}
                />
                <Legend wrapperStyle={{ color: "#aab4ce", fontSize: 10 }} />
                <Bar dataKey="released" name="Demo released" fill="#9d68ff" radius={[5, 5, 0, 0]} maxBarSize={28} isAnimationActive={false} />
                <Bar dataKey="remaining" name="Remaining allocation" fill="#45d6e8" fillOpacity={.72} radius={[5, 5, 0, 0]} maxBarSize={28} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState
            icon={CheckCircle2}
            title="Project analytics will appear here"
            description={isClient ? "Create a project to see its budget and demo ledger status." : "Accept a project to see phase allocations and demo release entries."}
          />
        )}
        <p className="pp-dashboard-demo-footnote"><Wallet size={13} /> Demo entries only. PayPact does not hold or transfer real money.</p>
      </Card>}
    </section>
  );
}

export default memo(DashboardInsights);
