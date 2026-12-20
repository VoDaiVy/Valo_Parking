import { Outlet, useMatch } from 'react-router-dom';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import '../styles/guestResponsive.css';

export default function MainLayout() {
  const hasMapToolbar = Boolean(useMatch('/parking-map'));
  return (
    <div className={`min-h-screen bg-[#FAFAFA] text-charcoal font-sans ${hasMapToolbar ? 'overflow-x-clip' : 'overflow-x-hidden'}`}>
      {!hasMapToolbar && <Navbar />}
      
      {/* Child page content is rendered here */}
      <main>
        <Outlet />
      </main>

      <Footer />
    </div>
  );
}
