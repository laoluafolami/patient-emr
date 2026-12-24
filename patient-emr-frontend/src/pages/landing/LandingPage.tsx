import React from 'react';
import { LandingNavbar } from './LandingNavbar';
import { HeroSection } from './HeroSection';
import { StatsSection } from './StatsSection';
import { TourVideoSection } from './TourVideoSection';
import { PatientJourneySection } from './PatientJourneySection';
import { FeaturesSection } from './FeaturesSection';
import { HowItWorksSection } from './HowItWorksSection';
import { PricingSection } from './PricingSection';
import { SecuritySection } from './SecuritySection';
import { CTASection } from './CTASection';
import { LandingFooter } from './LandingFooter';

export const LandingPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-white dark:bg-neutral-900">
      <LandingNavbar />
      <HeroSection />
      <StatsSection />
      <TourVideoSection />
      <PatientJourneySection />
      <FeaturesSection />
      <HowItWorksSection />
      <PricingSection />
      <SecuritySection />
      <CTASection />
      <LandingFooter />
    </div>
  );
};

export default LandingPage;
