import {
  AcademicStageId,
  CareerPathway,
  HigherEdSpecialization,
  IndustryCompany,
  MentorProfile,
  StreamType,
} from "@/types/phoenix";

export interface StageMetadata {
  id: AcademicStageId;
  stageNumber: number;
  label: string;
  shortLabel: string;
  ageOrClassRange: string;
  tagline: string;
  description: string;
  keyFocus: string[];
  accentColor: string;
}

export const ACADEMIC_STAGES: StageMetadata[] = [
  {
    id: "stage_1_6_8",
    stageNumber: 1,
    label: "Stage 1: Foundational Exploration",
    shortLabel: "Class 6–8",
    ageOrClassRange: "Classes 6 to 8",
    tagline: "Curiosity before specialization",
    description:
      "Students sample 12+ professional domains through safe, hands-on mini projects, discovering natural sparks without high-stakes pressure.",
    keyFocus: ["Domain Sampling", "Practical Making", "Curiosity Logs", "Teacher Verification"],
    accentColor: "#7C3AED",
  },
  {
    id: "stage_2_9_10",
    stageNumber: 2,
    label: "Stage 2: Capability & Stream Discovery",
    shortLabel: "Class 9–10",
    ageOrClassRange: "Classes 9 to 10",
    tagline: "Evidence-based stream clarity",
    description:
      "Interdisciplinary projects reveal demonstrated strengths, growth edges, and authentic interest patterns to guide Class 11–12 stream choices without coercion.",
    keyFocus: ["Capability Signals", "Skill Gap Awareness", "Stream Exploration", "Counsellor Guidance"],
    accentColor: "#6D28D9",
  },
  {
    id: "stage_3_11_12",
    stageNumber: 3,
    label: "Stage 3: Stream Specialization",
    shortLabel: "Class 11–12",
    ageOrClassRange: "Classes 11 to 12",
    tagline: "Depth inside Science, Commerce, Humanities or Vocational tracks",
    description:
      "Stream-aligned experiments, financial simulations, behavioral research, and applied technical projects build pre-university portfolio depth.",
    keyFocus: ["Stream Depth", "Research Rigor", "Higher-Ed Readiness", "Verified Portfolio"],
    accentColor: "#5B21B6",
  },
  {
    id: "stage_4_graduation",
    stageNumber: 4,
    label: "Stage 4: Degree & Industry Simulation",
    shortLabel: "Graduation",
    ageOrClassRange: "Undergraduate Years",
    tagline: "Solve real industry problems during your degree",
    description:
      "Degree-specific capstones across engineering, business, sciences, law, design, and humanities mirror workplace deliverables and specialization tracks.",
    keyFocus: ["Degree Tracks", "Specialization Fit", "Industry Briefs", "Verified Skill Proof"],
    accentColor: "#4338CA",
  },
  {
    id: "stage_5_career_prep",
    stageNumber: 5,
    label: "Stage 5: Career Readiness & Launch",
    shortLabel: "Career Prep",
    ageOrClassRange: "Final Year & Transition",
    tagline: "Close skill gaps with precision",
    description:
      "Targeted skill-gap diagnostics, mock interviews, aptitude drills, communication coaching, and industry mentorship convert academic learning into job readiness.",
    keyFocus: ["Skill Gap Closure", "Mock Interviews", "Resume & Portfolio", "Industry Mentors"],
    accentColor: "#3730A3",
  },
  {
    id: "stage_6_employment",
    stageNumber: 6,
    label: "Stage 6: Consent-Based Employment",
    shortLabel: "Employment",
    ageOrClassRange: "Eligible Graduates",
    tagline: "Proof-first hiring, never blind resumes",
    description:
      "Adult graduates who explicitly opt into visibility connect with companies through verified skill evidence and project portfolios—never exposing school-age learners.",
    keyFocus: ["Consent-Based Matching", "Portfolio Hiring", "Direct Applications", "Structured Interviews"],
    accentColor: "#312E81",
  },
];

export interface StreamGuideInfo {
  stream: Exclude<StreamType, "Undecided">;
  headline: string;
  overview: string;
  coreSubjects: string[];
  projectExamples: string[];
  emergingCareers: string[];
  signalsToLookFor: string[];
}

export const STREAM_EXPLORATION_GUIDES: StreamGuideInfo[] = [
  {
    stream: "Science",
    headline: "Inquiry, Systems, Technology & Healthcare",
    overview:
      "Ideal for learners who enjoy testing hypotheses, building technical prototypes, analyzing quantitative models, or investigating biological and physical phenomena.",
    coreSubjects: ["Physics", "Chemistry", "Mathematics", "Biology", "Computer Science"],
    projectExamples: [
      "Smart Water Conservation System",
      "Damped Harmonic Oscillator Simulation",
      "Emergency Ambulance Shortest-Path Router",
    ],
    emergingCareers: ["Data Analyst", "AI Systems Engineer", "Biotechnologist", "Civil/EV Engineer", "Clinician"],
    signalsToLookFor: ["Curiosity about how systems work", "Comfort with quantitative debugging", "Enjoyment of lab or coding iteration"],
  },
  {
    stream: "Commerce",
    headline: "Markets, Finance, Entrepreneurship & Operations",
    overview:
      "Suited for students drawn to how organizations create value, manage capital, understand consumer behavior, and optimize supply chains.",
    coreSubjects: ["Accountancy", "Business Studies", "Economics", "Applied Mathematics", "Entrepreneurship"],
    projectExamples: [
      "Neighborhood Kirana Digital Inventory Prototype",
      "D2C Startup Financial Model & Accounting Simulation",
      "School Tuck-Shop Micro-Business Plan",
    ],
    emergingCareers: ["Financial Analyst", "Product Manager", "Chartered Accountant", "Supply-Chain Strategist", "Founder"],
    signalsToLookFor: ["Interest in pricing, margins, and trade-offs", "Structured spreadsheet thinking", "Persuasive stakeholder communication"],
  },
  {
    stream: "Humanities",
    headline: "Human Behavior, Policy, Design, Law & Culture",
    overview:
      "Great for thinkers fascinated by society, governance, psychology, ethics, historical context, communication, and human-centered problem solving.",
    coreSubjects: ["Psychology", "Political Science", "Economics", "Sociology", "History", "Literature"],
    projectExamples: [
      "Public Transport Accessibility Policy Brief",
      "Adolescent Digital Attention & Study Habits Research",
      "Digital Heritage Preservation Blueprint",
    ],
    emergingCareers: ["UX Researcher", "Public Policy Analyst", "Corporate Counsel", "Organizational Psychologist", "Journalist"],
    signalsToLookFor: ["Strong empathy and interview observation", "Structured argumentation and writing", "Interest in social systems and ethics"],
  },
  {
    stream: "Vocational",
    headline: "Applied Craft, Digital Operations & Industry Readiness",
    overview:
      "Designed for hands-on builders who thrive on immediate real-world execution, technical trades, digital workflows, healthcare support, and applied enterprise.",
    coreSubjects: ["Digital Operations", "Applied IT & Automation", "Design Prototyping", "Business Workflows"],
    projectExamples: [
      "Local Service Business Digital Operations & CRM Setup",
      "Senior-Friendly Telehealth Interface Redesign",
      "Solar Thermal & Energy Audit Execution",
    ],
    emergingCareers: ["Operations Specialist", "UI Prototyper", "Renewable Energy Technician", "Digital Commerce Manager"],
    signalsToLookFor: ["Preference for tangible outcomes over abstract theory", "Rapid tool adoption", "Reliability in operational execution"],
  },
];

export const SEED_CAREERS: CareerPathway[] = [
  {
    id: "career-data-analyst",
    title: "Data Analyst",
    category: "Technology",
    overview:
      "Transform raw operational, environmental, and customer datasets into clear visualizations, statistical insights, and strategic business decisions.",
    averageGrowthOutlook: "+23% projected growth (High Demand)",
    requiredSkills: [
      { name: "SQL", targetLevel: 85 },
      { name: "Python", targetLevel: 75 },
      { name: "Statistics", targetLevel: 80 },
      { name: "Excel", targetLevel: 85 },
      { name: "Data Visualization", targetLevel: 85 },
      { name: "Critical Thinking", targetLevel: 80 },
    ],
    educationPathways: [
      "Class 11-12: Science or Commerce with Mathematics / CS",
      "Graduation: B.Tech CS/IT, B.Sc Statistics, Economics, or BCA",
      "Specializations: Business Analytics, Applied Data Science",
    ],
    relatedDomains: ["Technology", "Mathematics", "Business", "Finance"],
    relatedProjectIds: ["proj-grad-data-retail", "proj-smart-water", "proj-air-quality"],
    developmentRecommendations: [
      "Practice SQL joins, window functions, and cohort queries on realistic order logs",
      "Build 2 end-to-end visual dashboards explaining business trade-offs",
      "Complete Statistics hypothesis-testing and variance drills",
    ],
    sampleRoles: ["Junior Data Analyst", "Product Analyst", "Operations Intelligence Associate"],
  },
  {
    id: "career-iot-engineer",
    title: "IoT & Sustainable Systems Engineer",
    category: "Engineering",
    overview:
      "Architect connected sensor systems, embedded logic, and smart infrastructure solutions for water conservation, clean energy, and urban resilience.",
    averageGrowthOutlook: "+19% projected growth",
    requiredSkills: [
      { name: "IoT System Design", targetLevel: 85 },
      { name: "Python / Logic Flow", targetLevel: 80 },
      { name: "Water Conservation Engineering", targetLevel: 75 },
      { name: "Energy Modeling", targetLevel: 75 },
      { name: "Technical Documentation", targetLevel: 80 },
      { name: "Cost-Benefit Analysis", targetLevel: 75 },
    ],
    educationPathways: [
      "Class 11-12: Science (Physics, Chemistry, Mathematics)",
      "Graduation: B.Tech Electrical, Electronics, Mechanical, or CS",
      "Specializations: Embedded Systems, Smart Grids, Sustainable Engineering",
    ],
    relatedDomains: ["Technology", "Engineering", "Environment", "Science"],
    relatedProjectIds: ["proj-smart-water", "proj-campus-energy", "proj-ind-greengrid"],
    developmentRecommendations: [
      "Test hardware-in-the-loop sensor edge cases (noise, power outage, calibration)",
      "Quantify environmental and financial ROI in every engineering proposal",
    ],
    sampleRoles: ["Embedded Systems Engineer", "Smart Infrastructure Analyst", "Sustainability Engineer"],
  },
  {
    id: "career-product-manager",
    title: "Associate Product Manager",
    category: "Business",
    overview:
      "Sit at the intersection of technology, user empathy, and business economics—translating real user problems into prioritized product roadmaps.",
    averageGrowthOutlook: "+18% projected growth",
    requiredSkills: [
      { name: "User Research", targetLevel: 85 },
      { name: "Product Design", targetLevel: 75 },
      { name: "Data Visualization", targetLevel: 75 },
      { name: "Business Analysis", targetLevel: 85 },
      { name: "Cost-Benefit Analysis", targetLevel: 80 },
      { name: "Critical Thinking", targetLevel: 85 },
    ],
    educationPathways: [
      "Class 11-12: Any stream (Science, Commerce, or Humanities with Analytical Math)",
      "Graduation: B.Tech, BBA, Economics, or Design",
      "Specializations: Product Strategy, Digital Ventures, Human-Computer Interaction",
    ],
    relatedDomains: ["Business", "Technology", "Design", "Communication"],
    relatedProjectIds: ["proj-local-commerce", "proj-ui-accessible", "proj-smart-water"],
    developmentRecommendations: [
      "Run structured discovery interviews before jumping to solution wireframes",
      "Practice writing crisp PRDs with measurable success metrics",
    ],
    sampleRoles: ["Associate Product Manager", "Product Analyst", "Growth Strategist"],
  },
  {
    id: "career-biotech-researcher",
    title: "Healthcare & Biotechnology Specialist",
    category: "Healthcare",
    overview:
      "Develop affordable diagnostics, clinical workflows, and evidence-backed public health interventions improving community medical access.",
    averageGrowthOutlook: "+21% projected growth",
    requiredSkills: [
      { name: "Assay Design", targetLevel: 80 },
      { name: "Biostatistics", targetLevel: 80 },
      { name: "Experimental Controls", targetLevel: 85 },
      { name: "Scientific Communication", targetLevel: 80 },
      { name: "Research Methodology", targetLevel: 85 },
    ],
    educationPathways: [
      "Class 11-12: Science (Biology, Chemistry, Physics/Math)",
      "Graduation: B.Tech Biotechnology, B.Sc Microbiology, Life Sciences, or MBBS/Allied Health",
      "Specializations: Point-of-Care Diagnostics, Clinical Biostatistics",
    ],
    relatedDomains: ["Healthcare awareness", "Science", "Research"],
    relatedProjectIds: ["proj-grad-biotech", "proj-bio-diagnostics", "proj-ind-medbridge"],
    developmentRecommendations: [
      "Master sample-size estimation and sensitivity/specificity tradeoffs",
      "Document biosafety and ethical review steps cleanly",
    ],
    sampleRoles: ["Clinical Research Associate", "Diagnostic R&D Analyst", "Healthcare Operations Specialist"],
  },
  {
    id: "career-ux-designer",
    title: "Product & Accessibility UX Designer",
    category: "Design",
    overview:
      "Craft intuitive, inclusive digital interfaces and design systems tested directly with diverse real-world users.",
    averageGrowthOutlook: "+16% projected growth",
    requiredSkills: [
      { name: "Design Systems", targetLevel: 85 },
      { name: "UX Research", targetLevel: 85 },
      { name: "Accessibility", targetLevel: 85 },
      { name: "Prototyping", targetLevel: 80 },
      { name: "Empathy Interviews", targetLevel: 80 },
    ],
    educationPathways: [
      "Class 11-12: Humanities, Science, or Vocational Design",
      "Graduation: B.Des, B.Tech HCI, Psychology, or Visual Communication",
    ],
    relatedDomains: ["Design", "Creativity", "Communication", "Technology"],
    relatedProjectIds: ["proj-grad-design", "proj-ui-accessible", "proj-scratch-story"],
    developmentRecommendations: [
      "Document before/after usability metrics from live 5-user task tests",
      "Build reusable accessible component specs with WCAG contrast checks",
    ],
    sampleRoles: ["UX Designer", "Design Systems Associate", "UX Researcher"],
  },
  {
    id: "career-fin-analyst",
    title: "Corporate Finance & Fintech Risk Analyst",
    category: "Finance",
    overview:
      "Evaluate startup unit economics, cash-flow resilience, and digital payment risk signals to guide capital and compliance decisions.",
    averageGrowthOutlook: "+15% projected growth",
    requiredSkills: [
      { name: "Financial Accounting", targetLevel: 85 },
      { name: "Cash-Flow Modeling", targetLevel: 85 },
      { name: "Excel", targetLevel: 90 },
      { name: "Risk Analytics", targetLevel: 80 },
      { name: "SQL", targetLevel: 70 },
    ],
    educationPathways: [
      "Class 11-12: Commerce with Mathematics / Economics",
      "Graduation: B.Com (Hons), BBA Finance, BA Economics",
    ],
    relatedDomains: ["Finance", "Business", "Mathematics"],
    relatedProjectIds: ["proj-commerce-ledger", "proj-ind-fintech-fraud", "proj-pocket-budget"],
    developmentRecommendations: [
      "Connect 3-statement financial models with sensitivity stress tests",
      "Pair accounting fluency with SQL data extraction skills",
    ],
    sampleRoles: ["Financial Analyst", "Risk Operations Analyst", "Venture Analyst"],
  },
  {
    id: "career-climate-specialist",
    title: "Climate & Urban Sustainability Strategist",
    category: "Environment",
    overview:
      "Design sponge-city infrastructure, renewable microgrids, and verifiable waste-reduction programs for cities and enterprises.",
    averageGrowthOutlook: "+22% projected growth",
    requiredSkills: [
      { name: "Hydrology Modeling", targetLevel: 75 },
      { name: "Energy Modeling", targetLevel: 80 },
      { name: "Environmental Auditing", targetLevel: 85 },
      { name: "Data Visualization", targetLevel: 75 },
      { name: "Policy Analysis", targetLevel: 75 },
    ],
    educationPathways: [
      "Class 11-12: Science or Geography/Economics",
      "Graduation: Civil/Environmental Engineering, Environmental Science, Urban Planning",
    ],
    relatedDomains: ["Environment", "Engineering", "Public policy", "Science"],
    relatedProjectIds: ["proj-grad-civil-flood", "proj-ind-greengrid", "proj-plastic-audit"],
    developmentRecommendations: [
      "Quantify carbon, water, and cost savings side-by-side",
      "Practice translating engineering specs into municipal policy briefs",
    ],
    sampleRoles: ["Sustainability Analyst", "ESG Consultant", "Urban Resilience Planner"],
  },
  {
    id: "career-policy-counsel",
    title: "Tech Policy & AI Governance Specialist",
    category: "Public service",
    overview:
      "Shape responsible data privacy, civic infrastructure, and ethical AI rules across governments, think tanks, and enterprises.",
    averageGrowthOutlook: "+17% projected growth",
    requiredSkills: [
      { name: "Policy Analysis", targetLevel: 85 },
      { name: "Legal Research", targetLevel: 85 },
      { name: "AI Governance", targetLevel: 80 },
      { name: "Persuasive Writing", targetLevel: 85 },
      { name: "Critical Thinking", targetLevel: 85 },
    ],
    educationPathways: [
      "Class 11-12: Humanities, Commerce, or Science",
      "Graduation: BA LLB, Political Science, Public Policy, Economics",
    ],
    relatedDomains: ["Public policy", "Research", "Communication", "Social innovation"],
    relatedProjectIds: ["proj-grad-law-ai", "proj-civic-debate", "proj-humanities-psych"],
    developmentRecommendations: [
      "Draft policy memos balancing citizen privacy, cost, and operational feasibility",
      "Study comparative global AI and data protection statutes",
    ],
    sampleRoles: ["Public Policy Associate", "Privacy Compliance Analyst", "Legal-Tech Researcher"],
  },
  {
    id: "career-edtech-educator",
    title: "Learning Experience & Curriculum Designer",
    category: "Education",
    overview:
      "Create interactive STEM, civic, and skill-based learning modules backed by cognitive psychology and assessment analytics.",
    averageGrowthOutlook: "+14% projected growth",
    requiredSkills: [
      { name: "Storyboarding", targetLevel: 80 },
      { name: "Behavioral Research", targetLevel: 80 },
      { name: "Interactive Media", targetLevel: 75 },
      { name: "Visual Communication", targetLevel: 85 },
    ],
    educationPathways: [
      "Class 11-12: Humanities, Science, or Commerce",
      "Graduation: Psychology, Education, Design, or Subject Honours + Pedagogy",
    ],
    relatedDomains: ["Creativity", "Communication", "Research", "Design"],
    relatedProjectIds: ["proj-scratch-story", "proj-humanities-psych", "proj-first-aid-kit"],
    developmentRecommendations: [
      "Test learning prototypes with real younger learners and measure comprehension gains",
    ],
    sampleRoles: ["Instructional Designer", "Curriculum Architect", "EdTech Product Specialist"],
  },
  {
    id: "career-social-researcher",
    title: "Behavioral & Social Impact Researcher",
    category: "Social sciences",
    overview:
      "Investigate human habits, heritage preservation, and community interventions using mixed quantitative and ethnographic methods.",
    averageGrowthOutlook: "+13% projected growth",
    requiredSkills: [
      { name: "Behavioral Research", targetLevel: 85 },
      { name: "Ethics & Consent", targetLevel: 85 },
      { name: "Qualitative Coding", targetLevel: 80 },
      { name: "Archival Research", targetLevel: 80 },
      { name: "Statistics", targetLevel: 75 },
    ],
    educationPathways: [
      "Class 11-12: Humanities / Social Sciences",
      "Graduation: Psychology, Sociology, Archaeology, Anthropology, Economics",
    ],
    relatedDomains: ["Research", "Social innovation", "Communication"],
    relatedProjectIds: ["proj-humanities-psych", "proj-grad-arch-heritage", "proj-civic-debate"],
    developmentRecommendations: [
      "Combine structured field interviews with reproducible statistical summaries",
    ],
    sampleRoles: ["Social Impact Analyst", "Behavioral Researcher", "Heritage Conservationist"],
  },
  {
    id: "career-ai-ml-researcher",
    title: "Applied AI & Quantitative Researcher",
    category: "Research",
    overview:
      "Build interpretable machine learning pipelines, simulation models, and verifiable decision systems across science and industry.",
    averageGrowthOutlook: "+26% projected growth",
    requiredSkills: [
      { name: "Python", targetLevel: 90 },
      { name: "Machine Learning", targetLevel: 85 },
      { name: "Statistics", targetLevel: 85 },
      { name: "SQL", targetLevel: 80 },
      { name: "Ethical AI", targetLevel: 80 },
      { name: "Algorithmic Complexity", targetLevel: 80 },
    ],
    educationPathways: [
      "Class 11-12: Science (PCM + Computer Science)",
      "Graduation: B.Tech CS/AI, B.Sc Mathematics/Data Science",
    ],
    relatedDomains: ["Technology", "Research", "Mathematics", "Science"],
    relatedProjectIds: ["proj-grad-cs-ml", "proj-cs-pathfinder", "proj-ind-fintech-fraud"],
    developmentRecommendations: [
      "Always pair model accuracy metrics with explainability and subgroup fairness checks",
    ],
    sampleRoles: ["Junior ML Engineer", "Applied AI Analyst", "Decision Science Associate"],
  },
];

export const SEED_SPECIALIZATIONS: HigherEdSpecialization[] = [
  {
    id: "spec-cs-ai",
    degree: "B.Tech / B.Sc Computer Science",
    category: "Technical",
    specialization: "Applied Data Engineering & Responsible AI",
    overview:
      "Combines relational data systems, interpretable machine learning, graph algorithms, and bias-audited software engineering.",
    relatedDomains: ["Technology", "Mathematics", "Research"],
    relevantProjectIds: ["proj-grad-cs-ml", "proj-ind-fintech-fraud", "proj-cs-pathfinder"],
    requiredSkills: ["Python", "SQL", "Machine Learning", "Algorithmic Complexity", "Ethical AI"],
    learningRecommendations: [
      "Complete Explainable Student Dropout Early-Warning Pipeline",
      "Participate in NovaPay Labs UPI Anomaly Challenge",
    ],
    careerOutcomes: ["Applied AI Analyst", "Data Engineer", "ML Systems Developer"],
  },
  {
    id: "spec-it-analytics",
    degree: "B.Tech / B.Sc Information Technology",
    category: "Technical",
    specialization: "Enterprise Analytics & Cloud Operations",
    overview:
      "Focuses on turning multi-source operational logs into reliable business intelligence dashboards and resilient digital systems.",
    relatedDomains: ["Technology", "Business", "Finance"],
    relevantProjectIds: ["proj-grad-data-retail", "proj-ind-fintech-fraud"],
    requiredSkills: ["SQL", "Excel", "Data Visualization", "Statistics", "Python"],
    learningRecommendations: [
      "Master SQL CTEs and cohort retention analysis",
      "Pair dashboard storytelling with financial impact quantification",
    ],
    careerOutcomes: ["Data Analyst", "BI Developer", "Product Operations Analyst"],
  },
  {
    id: "spec-mech-ev",
    degree: "B.Tech Mechanical / Electrical Engineering",
    category: "Technical",
    specialization: "Electric Mobility & Clean Energy Systems",
    overview:
      "Deepens thermal management, CAD design for manufacturing, battery dispatch optimization, and sustainable power infrastructure.",
    relatedDomains: ["Engineering", "Environment", "Science"],
    relevantProjectIds: ["proj-grad-mech-ev", "proj-ind-greengrid", "proj-campus-energy"],
    requiredSkills: ["Thermal Analysis", "CAD Modeling", "Energy Systems", "Engineering Simulation"],
    learningRecommendations: [
      "Complete EV Battery Pack Thermal Management CAD project",
      "Solve VerdantGrid Cold-Chain Solar dispatch challenge",
    ],
    careerOutcomes: ["EV Thermal Engineer", "Energy Systems Analyst", "CleanTech Product Engineer"],
  },
  {
    id: "spec-bba-fintech",
    degree: "BBA / B.Com (Hons) / BA Economics",
    category: "Business",
    specialization: "Digital Business Strategy & Financial Analytics",
    overview:
      "Bridges corporate finance, unit economics, healthcare/retail operations, and SQL-backed commercial decision making.",
    relatedDomains: ["Business", "Finance", "Communication"],
    relevantProjectIds: ["proj-commerce-ledger", "proj-grad-data-retail", "proj-ind-medbridge"],
    requiredSkills: ["Financial Accounting", "Cash-Flow Modeling", "Business Analysis", "Excel", "Data Visualization"],
    learningRecommendations: [
      "Build a 3-statement startup model with sensitivity stress tests",
      "Solve MedBridge Health triage queue optimization brief",
    ],
    careerOutcomes: ["Financial Analyst", "Associate Product Manager", "Operations Strategist"],
  },
  {
    id: "spec-biotech-health",
    degree: "B.Tech / B.Sc Biotechnology",
    category: "Science",
    specialization: "Point-of-Care Diagnostics & Translational Health",
    overview:
      "Prepares science graduates for biomedical R&D, biostatistical validation, and regulatory-ready diagnostic engineering.",
    relatedDomains: ["Science", "Healthcare awareness", "Research"],
    relevantProjectIds: ["proj-grad-biotech", "proj-bio-diagnostics"],
    requiredSkills: ["Assay Design", "Biostatistics", "Experimental Controls", "Regulatory Strategy"],
    learningRecommendations: [
      "Design lateral-flow diagnostic validation matrix",
      "Practice clinical sample-size and predictive-value math",
    ],
    careerOutcomes: ["Diagnostic R&D Associate", "Clinical Research Analyst", "Biotech Quality Specialist"],
  },
  {
    id: "spec-humanities-arch",
    degree: "BA Psychology / Archaeology / Social Sciences",
    category: "Humanities",
    specialization: "Behavioral Research & Digital Heritage",
    overview:
      "Equips humanities students with rigorous empirical methods, archival preservation workflows, and human-centered policy insights.",
    relatedDomains: ["Research", "Communication", "Social innovation"],
    relevantProjectIds: ["proj-grad-arch-heritage", "proj-humanities-psych"],
    requiredSkills: ["Behavioral Research", "Archival Research", "Ethics & Consent", "Qualitative Coding"],
    learningRecommendations: [
      "Document a regional monument with digital photogrammetry planning",
      "Run an ethical behavioral study with anonymized datasets",
    ],
    careerOutcomes: ["UX Researcher", "Heritage Conservation Planner", "Social Impact Researcher"],
  },
  {
    id: "spec-law-design",
    degree: "BA LLB / B.Des (Professional Tracks)",
    category: "Professional",
    specialization: "AI Governance Law & Inclusive Product Design",
    overview:
      "Cross-functional professional tracks tackling data privacy compliance, ethical hiring governance, and accessible fintech UX.",
    relatedDomains: ["Public policy", "Design", "Technology"],
    relevantProjectIds: ["proj-grad-law-ai", "proj-grad-design"],
    requiredSkills: ["Legal Research", "AI Governance", "Design Systems", "Accessibility", "UX Research"],
    learningRecommendations: [
      "Draft an enforceable DPDP/GDPR AI Hiring Compliance Charter",
      "Prototype and user-test a multilingual voice-assisted payment flow",
    ],
    careerOutcomes: ["Privacy & AI Counsel", "Product Designer", "Policy Strategist"],
  },
];

export const SEED_COMPANIES: IndustryCompany[] = [
  {
    id: "comp-novapay",
    name: "NovaPay Labs",
    industry: "Fintech & Digital Payments",
    location: "Bengaluru, India (Hybrid)",
    tagline: "Securing real-time micro-commerce for 4M+ neighborhood merchants.",
    description:
      "NovaPay Labs builds fraud-resilient payment infrastructure and merchant cash-flow intelligence across emerging markets.",
    verifiedPartner: true,
  },
  {
    id: "comp-verdantgrid",
    name: "VerdantGrid Energy",
    industry: "CleanTech & Distributed Solar",
    location: "Pune, India (Hybrid)",
    tagline: "Smart microgrids and solar cold-chains for climate-resilient agriculture.",
    description:
      "VerdantGrid deploys IoT-monitored solar microgrids and energy-efficient cold storage across rural agricultural clusters.",
    verifiedPartner: true,
  },
  {
    id: "comp-medbridge",
    name: "MedBridge Health",
    industry: "HealthTech & Rural Diagnostics",
    location: "Hyderabad, India (Remote/Hybrid)",
    tagline: "Faster triage and affordable point-of-care diagnostics.",
    description:
      "MedBridge partners with primary clinics to cut diagnostic turnaround times through smart queue triage and biosensor kits.",
    verifiedPartner: true,
  },
];

export const SEED_MENTORS: MentorProfile[] = [
  {
    id: "mentor-1",
    name: "Rohan Deshmukh",
    role: "Staff Risk Data Scientist",
    companyId: "comp-novapay",
    companyName: "NovaPay Labs",
    expertise: ["SQL Analytics", "Fraud Anomaly Detection", "Python", "Data Storytelling"],
    bio: "9 years building interpretable merchant risk systems. Mentors students transitioning from academic projects to production analytics.",
    availability: "Thursdays 5:00–7:00 PM IST",
  },
  {
    id: "mentor-2",
    name: "Ananya Krishnan",
    role: "Lead Sustainable Systems Architect",
    companyId: "comp-verdantgrid",
    companyName: "VerdantGrid Energy",
    expertise: ["IoT Architecture", "Solar Microgrids", "Thermal & Energy Modeling", "Hardware Prototyping"],
    bio: "Passionate about mentoring Class 9–12 innovators and engineering graduates solving real water and energy challenges.",
    availability: "Saturdays 11:00 AM–1:00 PM IST",
  },
  {
    id: "mentor-3",
    name: "Dr. Siddharth Menon",
    role: "Head of Clinical Operations & Diagnostics",
    companyId: "comp-medbridge",
    companyName: "MedBridge Health",
    expertise: ["Biotech Assays", "Healthcare Triage", "Biostatistics", "Accessible Health UX"],
    bio: "Guides biotechnology and healthcare-interested students on experimental rigor and patient-safe product design.",
    availability: "Wednesdays 6:00–7:30 PM IST",
  },
];
