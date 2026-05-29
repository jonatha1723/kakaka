import React, { useState } from 'react';
import { Users, LogOut, Map, Home } from 'lucide-react';
import PlayTab from './Lobby/PlayTab';
import SocialTab from './Lobby/SocialTab';

interface LobbyProps {
  username: string;
  onPlay: () => void;
  onLogout: () => void;
}

export default function Lobby({ username, onPlay, onLogout }: LobbyProps) {
  const [activeTab, setActiveTab] = useState<'play' | 'social'>('play');

  return (
    <div className="min-h-screen bg-[#0a0a0f] text-white flex select-none font-sans">
      {/* Side Navigation */}
      <div className="w-20 md:w-64 border-r border-white/5 bg-[#07070a] flex flex-col pt-8 pb-6 transition-all duration-300">
        <nav className="flex-1 px-4 space-y-3">
          <button 
            onClick={() => setActiveTab('play')}
            className={`w-full flex items-center justify-center md:justify-start md:space-x-4 px-4 py-3.5 rounded-2xl transition-all duration-300 ${activeTab === 'play' ? 'bg-blue-600 text-white shadow-[0_0_25px_rgba(59,130,246,0.2)]' : 'text-neutral-500 hover:text-white hover:bg-white/5'}`}
          >
            <Home size={22} className={activeTab === 'play' ? 'text-white' : 'text-neutral-600'} />
            <span className="hidden md:block font-black text-sm uppercase tracking-tighter">Início</span>
          </button>
          
          <button 
            onClick={() => setActiveTab('social')}
            className={`w-full flex items-center justify-center md:justify-start md:space-x-4 px-4 py-3.5 rounded-2xl transition-all duration-300 ${activeTab === 'social' ? 'bg-blue-600 text-white shadow-[0_0_25px_rgba(59,130,246,0.2)]' : 'text-neutral-500 hover:text-white hover:bg-white/5'}`}
          >
            <Users size={22} className={activeTab === 'social' ? 'text-white' : 'text-neutral-600'} />
            <span className="hidden md:block font-black text-sm uppercase tracking-tighter">Social</span>
          </button>
        </nav>

        <div className="px-4">
          <div className="p-4 rounded-3xl bg-neutral-900/50 border border-white/5 flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="flex items-center space-x-3 overflow-hidden">
              <div className="min-w-9 min-h-9 bg-neutral-800 rounded-xl flex items-center justify-center font-black text-neutral-500 uppercase">{username[0]}</div>
              <div className="hidden md:flex flex-col overflow-hidden">
                <span className="text-[9px] font-black text-neutral-500 uppercase tracking-widest">Conectado</span>
                <span className="font-bold text-xs truncate">{username}</span>
              </div>
            </div>
            <button onClick={onLogout} className="p-2.5 rounded-xl bg-white/5 hover:bg-red-500/20 hover:text-red-400 transition-all cursor-pointer">
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto bg-grid-pattern relative flex flex-col pt-12 pb-24 px-6 md:px-16">
        <div className="absolute inset-0 bg-gradient-to-br from-blue-900/5 to-transparent pointer-events-none" />
        {activeTab === 'play' ? <PlayTab onPlay={onPlay} /> : <SocialTab username={username} />}
      </div>
    </div>
  );
}

