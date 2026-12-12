import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { PartnerVerification } from './PartnerVerification';
import { SeasonalTheme } from './SeasonalTheme';
import './styles.css';
import './desktop-workspace.css';
import './halloween.css';

const partnerRoute = /^#\/(partner-verification|partner-credentials)\/([a-f0-9]+)(?:\/([a-f0-9]+))?\/?$/.exec(window.location.hash);
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {partnerRoute ? <PartnerVerification mode={partnerRoute[1]} token={partnerRoute[2]} code={partnerRoute[3]} /> : <SeasonalTheme><App /></SeasonalTheme>}
  </React.StrictMode>,
);
