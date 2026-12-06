import { lazy, Suspense, useState } from "react";
import {
  ArrowDown, ArrowRight, ArrowUpRight, Bell, Check, ChevronDown, Clock3,
  FileCheck2, Layers3, ShieldCheck, Sparkles, Wallet
} from "lucide-react";
import { Button, Badge, Footer, Navbar, Skeleton } from "./components/ui";
import { Reveal, StaggerGroup, StaggerItem } from "./components/animation";

const HeroScene = lazy(() => import("./components/illustrations/HeroScene"));

const features = [
  [Layers3, "Project-specific phases", "Keep every delivery, amount and deadline connected to its original project."],
  [FileCheck2, "Submission and review trail", "Keep phase submissions, client feedback and decisions together."],
  [Bell, "Persistent notifications", "Return to a clear record of project updates in your workspace."],
  [Wallet, "Demo payment ledger", "Explore release records without charging, holding or transferring real money."],
  [ShieldCheck, "Project-scoped access", "Pair supported local workspaces with a project-specific access code."],
  [Clock3, "Clear status at a glance", "See which phases are ready, submitted, under review or complete."]
];

const questions = [
  ["Does PayPact hold the money itself?", "No. This prototype records demo funding and releases only. No real money is held, charged, or transferred."],
  ["Does PayPact automatically release payments after seven days?", "No. Automatic release timers are not implemented. A client approval can create a demo release record."],
  ["Can the client request changes?", "Yes. A client can request a revision with a note, which is added to the project activity history."],
  ["Does PayPact include a dispute mediator?", "A formal dispute process is not implemented. The project history can support a separate human review."],
  ["Can I connect my coding workspace?", "A project-specific connector workflow is available for the supported VS Code integration. Other editors are not represented as supported unless an integration is added."]
];

const workflow = [
  ["01", "Agree on the project", "The client creates one project with its own phases, deliverables, amounts and deadlines."],
  ["02", "Accept the project", "A freelancer accepts the open project and sees the same project's phase plan."],
  ["03", "Deliver phase work", "The assigned freelancer submits work against the currently available phase."],
  ["04", "Review together", "The client reviews the submission, approves it, or requests a revision with feedback."],
  ["05", "Record the demo outcome", "Approval creates an auditable demo ledger record; it does not move real funds."]
];

export default function LandingPage({ onOpenAuth }) {
  const [openQuestion, setOpenQuestion] = useState(0);

  return (
    <div className="pp-landing">
      <a className="pp-skip-link" href="#main-content">Skip to content</a>
      <div className="pp-announcement"><span className="pp-live-dot" /> A clearer way to work together <span aria-hidden="true">·</span> One project. Every phase. <a href="#how-it-works">See how it works <ArrowUpRight size={13} /></a></div>
      <Navbar
        links={[
          { href: "#how-it-works", label: "How it works" },
          { href: "#features", label: "Features" },
          { href: "#faq", label: "FAQ" },
          { href: "#about", label: "About" }
        ]}
        actions={
          <>
          <Button variant="ghost" onClick={() => onOpenAuth("login")}>Log in</Button>
          <Button onClick={() => onOpenAuth("register")}>Get started <ArrowUpRight size={16} /></Button>
          </>
        }
      />

      <main id="main-content">
        <section className="pp-hero" id="home">
          <div className="pp-hero-grid" aria-hidden="true" />
          <div className="pp-hero-copy">
            <Reveal>
              <Badge tone="neutral"><Sparkles size={13} /> THE PROJECT WORKSPACE FOR FREELANCE TEAMS</Badge>
              <h1>Work Together.<br /><span>Build Trust. Get Paid.</span></h1>
              <p className="pp-hero-lede">PayPact makes freelance collaboration transparent through project-based milestones and payment tracking.</p>
              <div className="pp-hero-actions">
                <Button onClick={() => onOpenAuth("register")}>Start Your Journey <ArrowRight size={17} /></Button>
                <a className="pp-text-link" href="#how-it-works">Explore How It Works <ArrowDown size={16} /></a>
              </div>
              <div className="pp-trust-points">
                <span><Check size={15} /> Project-specific phases</span>
                <span><Check size={15} /> Clear review history</span>
              </div>
            </Reveal>
          </div>
          <div className="pp-hero-art">
            <div className="pp-art-halo" />
            <Suspense fallback={<div className="pp-hero-scene-placeholder"><Skeleton height={330} /></div>}>
              <HeroScene />
            </Suspense>
            <div className="pp-floating-card pp-floating-status">
              <span className="pp-floating-icon"><Check size={15} /></span>
              <span><strong>Phase reviewed</strong><small>Project activity updated</small></span>
              <span className="pp-card-time">Now</span>
            </div>
            <div className="pp-floating-card pp-floating-ledger">
              <span className="pp-ledger-mark"><Wallet size={16} /></span>
              <span><strong>Demo ledger</strong><small>No funds transferred</small></span>
              <Badge tone="warning">DEMO</Badge>
            </div>
          </div>
          <div className="pp-hero-note"><ShieldCheck size={14} /> Illustrative workflow preview <span>·</span> Demo records only; no real funds transferred</div>
        </section>

        <section className="pp-workflow-strip" aria-label="PayPact workflow overview">
          <div><span className="pp-strip-number">01</span><strong>Define</strong><small>Project scope</small></div>
          <span className="pp-strip-line" />
          <div><span className="pp-strip-number">02</span><strong>Deliver</strong><small>One phase at a time</small></div>
          <span className="pp-strip-line" />
          <div><span className="pp-strip-number">03</span><strong>Review</strong><small>Feedback in context</small></div>
          <span className="pp-strip-line" />
          <div><span className="pp-strip-number">04</span><strong>Record</strong><small>Demo ledger entry</small></div>
        </section>

        <section className="pp-section pp-features" id="features">
          <Reveal className="pp-section-heading">
            <Badge>BUILT AROUND CLARITY</Badge>
            <h2>Every phase, in its<br /><span>right place.</span></h2>
            <p>Keep project plans, delivery work and decisions easy to follow without overstating what a demo payment record means.</p>
          </Reveal>
          <StaggerGroup className="pp-feature-grid">
            {features.map(([Icon, title, description], index) => (
              <StaggerItem className="pp-feature-card" key={title}>
                <span className={`pp-feature-icon pp-feature-icon-${index % 3}`}><Icon size={20} /></span>
                <h3>{title}</h3>
                <p>{description}</p>
                <span className="pp-feature-arrow" aria-hidden="true"><ArrowUpRight size={17} /></span>
              </StaggerItem>
            ))}
          </StaggerGroup>
        </section>

        <section className="pp-section pp-workflow-section" id="how-it-works">
          <div className="pp-workflow-panel">
            <Reveal className="pp-workflow-intro">
              <Badge tone="success"><span className="pp-small-dot" /> A SHARED PROJECT FLOW</Badge>
              <h2>Good work moves<br />one clear step <span>at a time.</span></h2>
              <p>Every phase stays attached to its project, so both sides can keep context as the work progresses.</p>
              <div className="pp-workflow-caveat"><ShieldCheck size={17} /><span>Payment actions in this build are clearly labelled demo records, not real settlement.</span></div>
            </Reveal>
            <StaggerGroup className="pp-steps">
              {workflow.map(([number, title, description]) => (
                <StaggerItem className="pp-step" key={number}>
                  <span className="pp-step-number">{number}</span>
                  <div><h3>{title}</h3><p>{description}</p></div>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </StaggerItem>
              ))}
            </StaggerGroup>
          </div>
        </section>

        <section className="pp-section pp-about" id="about">
          <Reveal className="pp-about-copy">
            <Badge>THE PAYPACT PRINCIPLE</Badge>
            <h2>Make the process<br /><span>easier to trust.</span></h2>
            <p>PayPact is a project workspace for freelancers and clients to define scope, follow phase progress and keep reviews visible. The payment ledger is a demonstration only—it does not hold or move funds.</p>
            <ul>
              <li><Check size={16} /> One independent project with its own phases</li>
              <li><Check size={16} /> Review feedback linked to the submitted work</li>
              <li><Check size={16} /> Demo payment status, clearly identified</li>
            </ul>
            <Button variant="secondary" onClick={() => onOpenAuth("register")}>Create your workspace <ArrowRight size={16} /></Button>
          </Reveal>
          <Reveal className="pp-about-visual" delay={.1}>
            <div className="pp-orbit pp-orbit-one" />
            <div className="pp-orbit pp-orbit-two" />
            <div className="pp-about-center"><ShieldCheck size={31} /><span>Shared context</span></div>
            <span className="pp-orbit-label pp-label-plan"><Layers3 size={15} /> Project plan</span>
            <span className="pp-orbit-label pp-label-review"><FileCheck2 size={15} /> Review history</span>
            <span className="pp-orbit-label pp-label-ledger"><Wallet size={15} /> Demo ledger</span>
          </Reveal>
        </section>

        <section className="pp-section pp-faq" id="faq">
          <Reveal className="pp-faq-heading">
            <Badge>GOOD TO KNOW</Badge>
            <h2>Clear answers.<br /><span>No fine print.</span></h2>
            <p>We want the prototype's current limits to be just as visible as its workflow.</p>
          </Reveal>
          <div className="pp-faq-list">
            {questions.map(([question, answer], index) => (
              <article className={`pp-faq-item${openQuestion === index ? " is-open" : ""}`} key={question}>
                <h3>
                  <button type="button" aria-expanded={openQuestion === index} onClick={() => setOpenQuestion(openQuestion === index ? -1 : index)}>
                    {question}<ChevronDown size={18} />
                  </button>
                </h3>
                {openQuestion === index && <p>{answer}</p>}
              </article>
            ))}
          </div>
        </section>

        <section className="pp-cta">
          <div className="pp-cta-glow" aria-hidden="true" />
          <Reveal>
            <Badge>READY WHEN YOU ARE</Badge>
            <h2>Start with a clearer<br /><span>project agreement.</span></h2>
            <p>Bring your next freelance collaboration into one shared workspace.</p>
            <Button onClick={() => onOpenAuth("register")}>Start Your Journey <ArrowUpRight size={17} /></Button>
            <small>Demo payment mode · No real funds held or transferred</small>
          </Reveal>
        </section>
      </main>

      <Footer links={[
        { href: "#features", label: "Features" },
        { href: "#how-it-works", label: "How it works" },
        { href: "#faq", label: "FAQ" }
      ]} />
    </div>
  );
}
