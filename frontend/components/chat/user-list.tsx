import { ConversationMeta, User } from "@/types/chat.types";
import { useUserStatus } from "@/contexts/WebSocketContext";
import { Users } from "lucide-react";
import Image from "next/image";
import { motion } from 'framer-motion';
import { memo } from "react";

interface UserItemProps {
  user: User;
  isSelected: boolean;
  onSelect: () => void;
  meta?: ConversationMeta;
  currentUserId?: string;
}

export const UserItem: React.FC<UserItemProps> = memo(({ user, isSelected, onSelect, meta, currentUserId }) => {
  const { isOnline } = useUserStatus(user.id);
  const last = meta?.lastMessage;
  return (
    <motion.div
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.98 }}
      className={`p-4 border-b border-white/10 cursor-pointer transition-all duration-200 ${isSelected
        ? 'bg-purple-500/20 border-purple-400'
        : 'hover:bg-white/5'
        }`}
      onClick={onSelect}
    >
      <div className="flex items-center gap-3">
        <div className="relative">
          <div className="w-12 h-12 rounded-full border-2 border-white/20 bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center text-white font-semibold overflow-hidden">
            {user.profile_photo ? (
              <Image
                src={user.profile_photo}
                alt={user.username}
                className="w-full h-full object-cover"
                width={48}
                height={48}
                unoptimized
              />
            ) : (
              user.username.charAt(0).toUpperCase()
            )}
          </div>
          {isOnline && (
            <span
              className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 border-black bg-green-500"
              aria-label="Online"
            />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between">
            <h3 className="text-white font-semibold truncate">{user.username}</h3>
            {Boolean(meta?.unreadCount) && (
              <span className="ml-2 min-w-5 h-5 px-1.5 rounded-full bg-pink-500 text-white text-xs font-semibold flex items-center justify-center">
                {meta!.unreadCount > 99 ? '99+' : meta!.unreadCount}
              </span>
            )}
          </div>
          <p className={`text-sm truncate ${meta?.unreadCount ? 'text-white' : 'text-white/60'}`}>
            {last ? `${last.senderId === currentUserId ? 'You: ' : ''}${last.content}` : 'Say hello 👋'}
          </p>
        </div>
      </div>
    </motion.div>
  );
});

UserItem.displayName = 'UserItem';

interface UserListProps {
  users: User[];
  selectedUserId: string | null;
  searchTerm: string;
  onSelectUser: (userId: string) => void;
  conversationMeta: Record<string, ConversationMeta>;
  currentUserId: string;
}

export const UserList: React.FC<UserListProps> = ({ users, selectedUserId, searchTerm, onSelectUser, conversationMeta, currentUserId }) => {
  const filteredUsers = users.filter(user =>
    `${user.username} ${user.first_name ?? ''} ${user.last_name ?? ''}`.toLowerCase().includes(searchTerm.toLowerCase())
  );

  if (filteredUsers.length === 0) {
    return (
      <div className="p-8 text-center text-white/60">
        <Users className="w-12 h-12 mx-auto mb-4 opacity-50" />
        <p>{users.length === 0 ? 'No matches yet. Like someone in Discover to start chatting.' : 'No users found'}</p>
      </div>
    );
  }

  return (
    <>
      {filteredUsers.map((user) => (
        <UserItem
          key={user.id}
          user={user}
          isSelected={selectedUserId === user.id}
          onSelect={() => onSelectUser(user.id)}
          meta={conversationMeta[user.id]}
          currentUserId={currentUserId}
        />
      ))}
    </>
  );
};
