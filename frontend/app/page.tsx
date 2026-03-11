import { HeroSection }         from '@/components/sections/HeroSection'
import { HowItWorksSection }   from '@/components/sections/HowItWorksSection'
import { AgentPipelineSection } from '@/components/sections/AgentPipelineSection'
import { PricingSection }       from '@/components/sections/PricingSection'
import { TestimonialsSection }  from '@/components/sections/TestimonialsSection'
import { FinalCTA }             from '@/components/sections/FinalCTA'

export default function HomePage() {
  return (
    <main>
      <HeroSection />
      <HowItWorksSection />
      <AgentPipelineSection />
      <PricingSection />
      <TestimonialsSection />
      <FinalCTA />
    </main>
  )
}
