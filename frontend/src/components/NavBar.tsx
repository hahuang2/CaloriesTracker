import { NavLink } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

export function NavBar() {
  const { logout } = useAuth();

  return (
    <nav className="navbar">
      <div className="navbar__brand">🔥 CaloriesTracker</div>
      <div className="navbar__links">
        <NavLink to="/dashboard" className={({ isActive }) => isActive ? 'navbar__link navbar__link--active' : 'navbar__link'}>
          Dashboard
        </NavLink>
        <NavLink to="/meals" className={({ isActive }) => isActive ? 'navbar__link navbar__link--active' : 'navbar__link'}>
          Log Meal
        </NavLink>
        <NavLink to="/goals" className={({ isActive }) => isActive ? 'navbar__link navbar__link--active' : 'navbar__link'}>
          Goals
        </NavLink>
      </div>
      <button className="navbar__logout" onClick={logout}>
        Logout
      </button>
    </nav>
  );
}

export default NavBar;
