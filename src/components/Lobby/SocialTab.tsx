import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Users, UserPlus, Search, Check, X, Clock } from 'lucide-react';

interface SocialTabProps {
  username: string;
}

export default function SocialTab({ username }: SocialTabProps) {
  const [friends, setFriends] = useState<string[]>([]);
  const [requests, setRequests] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [addUsername, setAddUsername] = useState('');

  const fetchData = async () => {
    const res = await fetch(`/api/social/${username}`);
    const data = await res.json();
    setFriends(data.friends);
    setRequests(data.requests);
  };

  useEffect(() => {
    fetchData();
  }, [username]);

  const acceptRequest = async (requester: string) => {
    await fetch('/api/social/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accepter: username, requester })
    });
    fetchData();
  };

  const sendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    await fetch('/api/social/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: username, to: addUsername })
    });
    setAddUsername('');
    alert('Pedido enviado!');
  };

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="relative z-10 max-w-4xl mx-auto space-y-8">
      <div className="flex items-center justify-between">
        <h2 className="text-3xl font-black flex items-center space-x-3">
          <Users className="text-blue-400" size={32} />
          <span>Rede Social</span>
        </h2>
        <div className="text-xs font-bold text-neutral-500 uppercase tracking-widest bg-white/5 px-4 py-2 rounded-lg border border-white/5">
          {friends.length} Amigos
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
        {/* Left Column: Friends List */}
        <div className="md:col-span-2 space-y-4">
          <div className="relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-500" size={18} />
            <input 
              type="text"
              placeholder="Procurar entre seus amigos..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-black/40 border border-white/5 rounded-2xl py-4 pl-12 pr-4 text-sm focus:outline-none focus:border-blue-500/50 transition-all font-medium"
            />
          </div>

          <div className="space-y-2">
            <h3 className="text-xs font-black text-neutral-500 uppercase tracking-tighter px-2">Lista de Amigos</h3>
            {friends.filter(f => f.toLowerCase().includes(searchTerm.toLowerCase())).map((friend) => (
              <div key={friend} className="bg-white/5 hover:bg-white/10 p-4 rounded-2xl border border-white/5 flex items-center justify-between transition-all cursor-pointer group">
                <div className="flex items-center space-x-4">
                  <div className="relative">
                    <div className="w-12 h-12 bg-neutral-800 rounded-xl flex items-center justify-center font-black text-neutral-400 text-lg uppercase cursor-default">
                      {friend[0]}
                    </div>
                    <div className="absolute -bottom-1 -right-1 w-4 h-4 bg-green-500 border-4 border-[#0a0a0f] rounded-full" />
                  </div>
                  <div>
                    <div className="font-bold text-white group-hover:text-blue-400 transition-colors">{friend}</div>
                  </div>
                </div>
                <button className="p-2.5 bg-neutral-800 hover:bg-neutral-700 rounded-xl text-white transition-colors">
                  <Clock size={16} />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Right Column: Requests & Search */}
        <div className="space-y-6">
          <form onSubmit={sendRequest} className="bg-white/5 p-4 rounded-3xl border border-white/5">
            <h3 className="text-xs font-black text-neutral-400 uppercase mb-2">Enviar Pedido</h3>
            <input 
              type="text"
              placeholder="Nome do usuário"
              value={addUsername}
              onChange={(e) => setAddUsername(e.target.value)}
              className="w-full bg-black/40 border border-white/5 rounded-2xl p-3 text-sm focus:outline-none mb-2"
            />
            <button type="submit" className="w-full bg-blue-600 hover:bg-blue-500 p-3 rounded-2xl font-black text-sm">Enviar Pedido</button>
          </form>

          <div className="bg-blue-600/10 border border-blue-500/20 p-6 rounded-3xl space-y-4">
            <h3 className="text-sm font-black text-blue-400 flex items-center space-x-2 uppercase">
              <UserPlus size={16} />
              <span>Pedidos de Amizade</span>
            </h3>
            <div className="space-y-2">
              {requests.map((req) => (
                <div key={req} className="bg-black/40 p-3 rounded-2xl flex items-center justify-between border border-white/5">
                  <span className="font-bold text-xs truncate max-w-[100px]">{req}</span>
                  <div className="flex space-x-1">
                    <button onClick={() => acceptRequest(req)} className="p-1.5 bg-green-500/20 text-green-500 hover:bg-green-500 hover:text-black rounded-lg transition-all"><Check size={14} /></button>
                    <button className="p-1.5 bg-red-500/20 text-red-500 hover:bg-red-500 hover:text-white rounded-lg transition-all"><X size={14} /></button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
}
